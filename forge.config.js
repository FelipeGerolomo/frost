import { homedir } from "node:os";
import { join } from "node:path";

const { APPLE_API_KEY, APPLE_API_ISSUER, FROST_SIGN } = process.env;
const signing = FROST_SIGN === "true"
    ? {
          osxSign: {
              optionsForFile: () => ({
                  entitlements: "entitlements.plist",
                  hardenedRuntime: true,
                  signatureFlags: "library",
              }),
          },
          osxNotarize: {
              appleApiKey: join(homedir(), "private_keys", `AuthKey_${APPLE_API_KEY}.p8`),
              appleApiKeyId: APPLE_API_KEY,
              appleApiIssuer: APPLE_API_ISSUER,
          },
      }
    : {};

export default {
    packagerConfig: {
        name: "Frost",
        platform: "darwin",
        icon: "./src/icons/AppIcon",
        appBundleId: "frost",
        out: "./out",
        // Copy build output and runtime dependencies, without shipping the
        // checkout or any binaries left behind by an old build.
        ignore: [/^\/(?!dist(?:\/|$)|node_modules(?:\/|$)|package\.json$|LICENSE$)/],
        ...signing,
        extendInfo: {
            LSUIElement: true,
        },
    },
    makers: [
        {
            name: "@electron-forge/maker-zip",
            platforms: ["darwin"],
        },
    ],
};
