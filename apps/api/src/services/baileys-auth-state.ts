import type {
  AuthenticationCreds,
  AuthenticationState,
  SignalDataTypeMap,
} from "@whiskeysockets/baileys";
import { BufferJSON, initAuthCreds } from "@whiskeysockets/baileys";
import { decryptAiSecret, encryptAiSecret } from "@smartcampus/config";
import type { PrismaClient } from "@smartcampus/database";

const CREDS_KEY_TYPE = "creds";
const CREDS_KEY_ID = "default";

export async function clearBaileysAuthState(
  prisma: PrismaClient,
  accountKey = "primary",
): Promise<void> {
  await prisma.whatsAppAuthState.deleteMany({
    where: { accountKey },
  });
}

export async function hasStoredBaileysCreds(
  prisma: PrismaClient,
  accountKey = "primary",
): Promise<boolean> {
  const count = await prisma.whatsAppAuthState.count({
    where: { accountKey, keyType: CREDS_KEY_TYPE, keyId: CREDS_KEY_ID },
  });
  return count > 0;
}

/**
 * Encrypted PostgreSQL-backed Baileys AuthenticationState.
 * Persists initial creds, subsequent creds updates, and all Signal key updates
 * using BufferJSON serialization and AES-256-GCM encryption.
 */
export async function usePostgresBaileysAuthState(
  prisma: PrismaClient,
  options: {
    readonly accountKey?: string;
    readonly masterKey: Buffer;
  },
): Promise<{
  readonly state: AuthenticationState;
  readonly saveCreds: () => Promise<void>;
}> {
  const accountKey = options.accountKey ?? "primary";
  const masterKey = options.masterKey;

  const credsRow = await prisma.whatsAppAuthState.findUnique({
    where: {
      accountKey_keyType_keyId: {
        accountKey,
        keyType: CREDS_KEY_TYPE,
        keyId: CREDS_KEY_ID,
      },
    },
  });

  let creds: AuthenticationCreds;
  if (credsRow) {
    const json = decryptAiSecret(credsRow.encryptedData, masterKey);
    creds = JSON.parse(json, BufferJSON.reviver) as AuthenticationCreds;
  } else {
    creds = initAuthCreds();
  }

  async function saveCreds(): Promise<void> {
    const serialized = JSON.stringify(creds, BufferJSON.replacer);
    const encryptedData = encryptAiSecret(serialized, masterKey);
    await prisma.whatsAppAuthState.upsert({
      where: {
        accountKey_keyType_keyId: {
          accountKey,
          keyType: CREDS_KEY_TYPE,
          keyId: CREDS_KEY_ID,
        },
      },
      create: {
        accountKey,
        keyType: CREDS_KEY_TYPE,
        keyId: CREDS_KEY_ID,
        encryptedData,
      },
      update: {
        encryptedData,
      },
    });
  }

  const keys: AuthenticationState["keys"] = {
    async get<T extends keyof SignalDataTypeMap>(type: T, ids: string[]) {
      const result: { [id: string]: SignalDataTypeMap[T] } = {};
      if (ids.length === 0) return result;

      const rows = await prisma.whatsAppAuthState.findMany({
        where: {
          accountKey,
          keyType: String(type),
          keyId: { in: ids },
        },
      });

      for (const row of rows) {
        const json = decryptAiSecret(row.encryptedData, masterKey);
        result[row.keyId] = JSON.parse(json, BufferJSON.reviver) as SignalDataTypeMap[T];
      }
      return result;
    },

    async set(data) {
      const operations: Array<() => Promise<unknown>> = [];

      for (const category of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
        const entries = data[category];
        if (!entries) continue;

        for (const id of Object.keys(entries)) {
          const value = entries[id];
          const keyType = String(category);
          if (value === null || value === undefined) {
            operations.push(() =>
              prisma.whatsAppAuthState.deleteMany({
                where: { accountKey, keyType, keyId: id },
              }),
            );
          } else {
            const encryptedData = encryptAiSecret(
              JSON.stringify(value, BufferJSON.replacer),
              masterKey,
            );
            operations.push(() =>
              prisma.whatsAppAuthState.upsert({
                where: {
                  accountKey_keyType_keyId: {
                    accountKey,
                    keyType,
                    keyId: id,
                  },
                },
                create: {
                  accountKey,
                  keyType,
                  keyId: id,
                  encryptedData,
                },
                update: {
                  encryptedData,
                },
              }),
            );
          }
        }
      }

      for (const op of operations) {
        await op();
      }
    },
  };

  return {
    state: { creds, keys },
    saveCreds,
  };
}
