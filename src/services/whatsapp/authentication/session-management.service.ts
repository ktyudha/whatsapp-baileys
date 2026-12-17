import { mkdir, readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { useMultiFileAuthState, type WASocket } from "@whiskeysockets/baileys";

import { log } from "@core/helpers/index.helper";
import env from "@/config/env.config";

export async function loadSession() {
  log.debug("WhatsApp: loading session", { authDir: env.WA_AUTH_DIR });

  return useMultiFileAuthState(env.WA_AUTH_DIR);
}

export async function clearSession() {
  // The auth dir is a Docker bind mount (cannot be renamed/removed itself), so move
  // its files into a backup subfolder instead of deleting: a wrongly-invalidated
  // session can then be restored by copying the files back.
  const dir = env.WA_AUTH_DIR;
  const backupName = `_backup-${Date.now()}`;

  await mkdir(join(dir, backupName), { recursive: true });

  for (const name of await readdir(dir)) {
    if (name.startsWith("_backup-")) continue;
    await rename(join(dir, name), join(dir, backupName, name));
  }

  log.warn("WhatsApp: session cleared (backup kept)", { authDir: dir, backup: backupName });
}

export function handleConnectionOpen(sock: WASocket) {
  log.info("WhatsApp: connection opened", {
    id: sock.user?.id,
    pushName: sock.user?.name,
  });
}
