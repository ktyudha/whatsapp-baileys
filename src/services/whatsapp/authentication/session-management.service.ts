import { mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { useMultiFileAuthState, type WASocket } from "@whiskeysockets/baileys";

import { log } from "@core/helpers/index.helper";
import env from "@/config/env.config";
import { clearContactNames } from "@services/whatsapp/webhook/webhook-events.service";

export async function loadSession() {
  log.debug("WhatsApp: loading session", { authDir: env.WA_AUTH_DIR });

  return useMultiFileAuthState(env.WA_AUTH_DIR);
}

async function isRegistered(dir: string) {
  try {
    const creds = JSON.parse(await readFile(join(dir, "creds.json"), "utf8"));
    return creds?.registered === true;
  } catch {
    return false;
  }
}

export async function clearSession() {
  clearContactNames();

  // The auth dir is a Docker bind mount (cannot be renamed/removed itself), so we
  // only ever touch its contents.
  const dir = env.WA_AUTH_DIR;
  const registered = await isRegistered(dir);
  const backupName = `_backup-${Date.now()}`;

  if (registered) {
    // A real (paired) session: move aside instead of deleting, so a
    // wrongly-invalidated session can be restored by copying the files back.
    await mkdir(join(dir, backupName), { recursive: true });
  }

  for (const name of await readdir(dir)) {
    if (name.startsWith("_backup-")) continue;

    if (registered) await rename(join(dir, name), join(dir, backupName, name));
    else await rm(join(dir, name), { recursive: true, force: true });
  }

  log.warn(
    registered
      ? "WhatsApp: session cleared (backup kept)"
      : "WhatsApp: unpaired session discarded (nothing worth backing up)",
    { authDir: dir, ...(registered && { backup: backupName }) },
  );
}

export function handleConnectionOpen(sock: WASocket) {
  log.info("WhatsApp: connection opened", {
    id: sock.user?.id,
    pushName: sock.user?.name,
  });
}
