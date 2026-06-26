#!/usr/bin/env node
import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { basename, resolve } from "node:path";

const DEFAULT_BASE_URL = "https://jtransfer.uk";

function usage() {
  console.log(`Usage:
  JTRANSFER_CLI_TOKEN=... npm run transfer -- workspaces [--base https://jtransfer.uk]
  JTRANSFER_CLI_TOKEN=... npm run transfer -- upload <workspace-id> <file-path> [--name file-name] [--type mime/type] [--link] [--base https://jtransfer.uk]
  JTRANSFER_CLI_TOKEN=... npm run transfer -- import-url <workspace-id> <url> [--name file-name] [--type mime/type] [--link] [--base https://jtransfer.uk]
  JTRANSFER_CLI_TOKEN=... npm run transfer -- imports <workspace-id> [--base https://jtransfer.uk]
  JTRANSFER_CLI_TOKEN=... npm run transfer -- link <file-id> [--base https://jtransfer.uk]

Examples:
  JTRANSFER_CLI_TOKEN=... npm run transfer -- workspaces
  JTRANSFER_CLI_TOKEN=... npm run transfer -- upload pkg_abc ./notes.txt --link
  JTRANSFER_CLI_TOKEN=... npm run transfer -- import-url pkg_abc 'https://example.com/model.safetensors' --link
  JTRANSFER_CLI_TOKEN=... npm run transfer -- imports pkg_abc
  JTRANSFER_CLI_TOKEN=... npm run transfer -- link file_abc
`);
}

function parseArgs(argv) {
  const positional = [];
  const options = {
    base: process.env.JTRANSFER_BASE_URL || DEFAULT_BASE_URL,
    token: process.env.JTRANSFER_CLI_TOKEN,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--base") {
      options.base = argv[++index];
    } else if (value === "--token") {
      options.token = argv[++index];
    } else if (value === "--name") {
      options.name = argv[++index];
    } else if (value === "--type") {
      options.type = argv[++index];
    } else if (value === "--link") {
      options.link = true;
    } else if (value === "--help" || value === "-h") {
      options.help = true;
    } else {
      positional.push(value);
    }
  }
  return { positional, options };
}

function apiUrl(baseUrl, pathname) {
  return new URL(pathname, baseUrl.replace(/\/?$/, "/"));
}

async function readJsonResponse(response) {
  const text = await response.text();
  let parsed = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { body: text };
    }
  }
  if (!response.ok) {
    const message = parsed?.error || parsed?.body || `${response.status} ${response.statusText}`;
    throw new Error(message);
  }
  return parsed;
}

async function listWorkspaces(baseUrl) {
  const response = await fetch(apiUrl(baseUrl, "/api/cli/workspaces"), {
    headers: authHeaders(),
  });
  return readJsonResponse(response);
}

async function writeJson(baseUrl, pathname, payload) {
  const response = await fetch(apiUrl(baseUrl, pathname), {
    method: "POST",
    headers: {
      ...authHeaders(),
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return readJsonResponse(response);
}

async function putPart(baseUrl, uploadSessionId, partNumber, partBlob) {
  const response = await fetch(
    apiUrl(baseUrl, `/api/cli/uploads/${encodeURIComponent(uploadSessionId)}/part/${partNumber}`),
    {
      method: "PUT",
      headers: {
        ...authHeaders(),
        "content-length": String(partBlob.size),
      },
      body: partBlob,
    }
  );
  return readJsonResponse(response);
}

async function abortUpload(baseUrl, uploadSessionId) {
  await fetch(apiUrl(baseUrl, `/api/cli/uploads/${encodeURIComponent(uploadSessionId)}`), {
    method: "DELETE",
    headers: authHeaders(),
  }).catch(() => undefined);
}

async function uploadFile(baseUrl, workspaceId, filePath, options) {
  const absolutePath = resolve(filePath);
  const fileStat = await stat(absolutePath);
  if (!fileStat.isFile()) {
    throw new Error(`${filePath} is not a file`);
  }
  const fileName = options.name || basename(absolutePath);
  const file = await openAsBlob(absolutePath, {
    type: options.type || "application/octet-stream",
  });
  const start = await writeJson(
    baseUrl,
    `/api/cli/workspaces/${encodeURIComponent(workspaceId)}/uploads/start`,
    {
      fileName,
      mimeType: options.type || "application/octet-stream",
      sizeBytes: fileStat.size,
    }
  );
  try {
    for (let index = 0; index < start.totalParts; index += 1) {
      const partNumber = index + 1;
      const offset = index * start.chunkSize;
      const part = file.slice(offset, Math.min(offset + start.chunkSize, file.size));
      await putPart(baseUrl, start.uploadSessionId, partNumber, part);
      process.stderr.write(`Uploaded part ${partNumber}/${start.totalParts}\n`);
    }
    await writeJson(baseUrl, `/api/cli/uploads/${encodeURIComponent(start.uploadSessionId)}/complete`, {});
  } catch (error) {
    await abortUpload(baseUrl, start.uploadSessionId);
    throw error;
  }
  return {
    file: {
      id: start.fileId,
      workspaceId,
      displayName: fileName,
      mimeType: options.type || "application/octet-stream",
      sizeBytes: fileStat.size,
      status: "processing",
    },
  };
}

async function createLink(baseUrl, fileId) {
  const response = await fetch(apiUrl(baseUrl, `/api/cli/files/${encodeURIComponent(fileId)}/public-link`), {
    method: "POST",
    headers: authHeaders(),
  });
  return readJsonResponse(response);
}

async function importUrl(baseUrl, workspaceId, sourceUrl, options) {
  return writeJson(baseUrl, `/api/cli/workspaces/${encodeURIComponent(workspaceId)}/import-url`, {
    url: sourceUrl,
    fileName: options.name,
    mimeType: options.type,
  });
}

async function listImports(baseUrl, workspaceId) {
  const response = await fetch(apiUrl(baseUrl, `/api/cli/workspaces/${encodeURIComponent(workspaceId)}/imports`), {
    headers: authHeaders(),
  });
  return readJsonResponse(response);
}

let activeToken = "";

function authHeaders() {
  return { authorization: `Bearer ${activeToken}` };
}

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

async function main() {
  const { positional, options } = parseArgs(process.argv.slice(2));
  const [command, first, second] = positional;
  if (options.help || !command) {
    usage();
    return;
  }
  if (!options.token) {
    throw new Error("Set JTRANSFER_CLI_TOKEN or pass --token");
  }
  activeToken = options.token;

  if (command === "workspaces") {
    printJson(await listWorkspaces(options.base));
    return;
  }

  if (command === "upload") {
    if (!first || !second) {
      throw new Error("upload requires <workspace-id> and <file-path>");
    }
    const upload = await uploadFile(options.base, first, second, options);
    if (options.link) {
      const link = await createLink(options.base, upload.file.id);
      printJson({ ...upload, publicLink: link.url });
    } else {
      printJson(upload);
    }
    return;
  }

  if (command === "import-url") {
    if (!first || !second) {
      throw new Error("import-url requires <workspace-id> and <url>");
    }
    const started = await importUrl(options.base, first, second, options);
    if (options.link) {
      const link = await createLink(options.base, started.import.fileId);
      printJson({ ...started, publicLink: link.url });
    } else {
      printJson(started);
    }
    return;
  }

  if (command === "imports") {
    if (!first) {
      throw new Error("imports requires <workspace-id>");
    }
    printJson(await listImports(options.base, first));
    return;
  }

  if (command === "link") {
    if (!first) {
      throw new Error("link requires <file-id>");
    }
    printJson(await createLink(options.base, first));
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
