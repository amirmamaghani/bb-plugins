// bb-plugin-model-viewer backend: turns the file BB is opening into BB's own streaming URL for it.
// Path and URL handling follows bb-plugin-media-viewer (MIT).
import path from "node:path";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const sourceSchema = z
  .object({
    kind: z.enum(["host", "thread-storage", "workspace"]),
    threadId: z.string().min(1).nullable(),
    environmentId: z.string().min(1).nullable(),
    projectId: z.string().min(1).nullable(),
    hostId: z.string().min(1).nullable(),
  })
  .strict();
export type ModelSource = z.infer<typeof sourceSchema>;

export const rpcContract = defineRpcContract({
  resolve: {
    input: z.object({ source: sourceSchema, path: z.string().min(1) }).strict(),
    output: z.object({ url: z.string(), name: z.string() }).strict(),
  },
});

/** A source-relative path with forward slashes and no way out of its root. */
function relativePath(file: string): string {
  const posix = file.replace(/\\/g, "/");
  if (posix.startsWith("/") || /^[a-zA-Z]:\//.test(posix)) throw new Error(`Expected a relative path, got ${file}`);
  if (posix.split("/").includes("..")) throw new Error(`Path must not contain "..": ${file}`);
  const normal = path.posix.normalize(posix);
  if (normal === "." || normal.startsWith("../")) throw new Error(`Path escapes its folder: ${file}`);
  return normal;
}

function absolutePath(file: string): string {
  if (!path.posix.isAbsolute(file)) throw new Error(`Expected an absolute path, got ${file}`);
  if (file.split("/").includes("..")) throw new Error(`Path must not contain "..": ${file}`);
  return path.posix.normalize(file);
}

const segments = (file: string) => file.split("/").filter(Boolean).map(encodeURIComponent).join("/");

export default async function plugin(bb: BbPluginApi) {
  async function fileUrl(source: ModelSource, file: string): Promise<string> {
    if (source.kind === "thread-storage") {
      if (!source.threadId) throw new Error("A thread-storage file needs its thread.");
      return `/api/v1/threads/${encodeURIComponent(source.threadId)}/thread-storage/files/${segments(relativePath(file))}`;
    }
    if (source.kind === "workspace") {
      const relative = relativePath(file);
      let environmentId = source.environmentId;
      if (!environmentId && !source.projectId && source.threadId) {
        const thread = await bb.sdk.threads.get({ threadId: source.threadId, include: "environment" });
        const environment = "environment" in thread ? thread.environment : null;
        if (!environment) throw new Error("This thread has no environment.");
        environmentId = environment.id;
      }
      if (environmentId) return `/api/v1/environments/${encodeURIComponent(environmentId)}/files/${segments(relative)}`;
      if (!source.projectId) throw new Error("A workspace file needs its environment or project.");
      const project = `/api/v1/projects/${encodeURIComponent(source.projectId)}`;
      return `${project}${source.hostId ? `/hosts/${encodeURIComponent(source.hostId)}` : ""}/files/${segments(relative)}`;
    }
    const absolute = absolutePath(file);
    let hostId = source.hostId;
    if (!hostId && source.environmentId) hostId = (await bb.sdk.environments.get({ environmentId: source.environmentId })).hostId;
    if (!hostId && source.threadId) hostId = (await bb.sdk.threads.storageLocation({ threadId: source.threadId })).hostId;
    if (!hostId) hostId = (await bb.sdk.system.config()).primaryHostId;
    if (!hostId) throw new Error("Could not tell which machine holds this file.");
    return `/api/v1/hosts/${encodeURIComponent(hostId)}/files/${segments(absolute)}`;
  }

  bb.rpc.register(rpcContract, {
    async resolve({ source, path: file }) {
      return { url: await fileUrl(source, file), name: path.posix.basename(file.replace(/\\/g, "/")) };
    },
  });
}
