import { bindings, defineConfig } from "cf/config";

/**
 * Secret-like files were detected but not read or migrated: .dev.vars.example. Only `secrets.required` entries are migrated.
 * @see https://developers.cloudflare.com/workers/configuration/secrets/
 */

export default defineConfig({
	worker: {
		name: "orbit402-stellar-mcp",
		compatibilityDate: "2025-12-01",
		compatibilityFlags: [
			"nodejs_compat",
		],
		entrypoint: "src/index.ts",
		observability: {
			enabled: true,
		},
		env: {
			SERVICE_NAME: bindings.text("Orbit402 Stellar x402 Gateway & MCP"),
			MERCHANT_ADDRESS: bindings.text("GCBV7BJ5IP73OKKECKAIGXORS4QYCJJGHF5Z5SR3OVY2MWC3JIHNMQ63"),
			HORIZON_URL: bindings.text("https://horizon-testnet.stellar.org"),
			SOROBAN_RPC_URL: bindings.text("https://soroban-testnet.stellar.org"),
			FRIENDBOT_URL: bindings.text("https://friendbot.stellar.org"),
			STELLAR_NETWORK_PASSPHRASE: bindings.text("Test SDF Network ; September 2015"),
			CAIP2_NETWORK: bindings.text("stellar:testnet"),
			CHALLENGE_TTL_SECONDS: bindings.text("300"),
			PUBLIC_BASE_URL: bindings.text("https://orbit402-stellar-mcp.uulltcy.workers.dev"),
			SOROBAN_ESCROW_CONTRACT_ID: bindings.text("CAJCLYT3BJ5JKZOKJBREAU4FNM7KJ4R7VXO2HYA6IOLHPUYSKOKJMWTE"),
			NATIVE_XLM_SAC_ID: bindings.text("CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"),
			ORBIT402_KV: bindings.kv({
				id: "0acbfaaec03a4660b61b8c492884fb74",
			}),
		},
	},
});
