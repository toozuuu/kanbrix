import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHttpConfig } from "../dist/http-config.js";

const baseEnv = {
  KANBRIX_URL: "https://board.example.com",
  KANBRIX_MCP_URL: "https://board.example.com/mcp",
};

test("treats empty and whitespace-only optional env vars as undefined", () => {
  const result = parseHttpConfig({
    ...baseEnv,
    KANBRIX_WORKSPACE: "   ",
    KANBRIX_OAUTH_ISSUER: "",
    KANBRIX_OAUTH_JWKS_URL: "  ",
    KANBRIX_OAUTH_BINDINGS_FILE: "",
    KANBRIX_MCP_ALLOW_PAT: "true",
    KANBRIX_MCP_PORT: " ",
    KANBRIX_MCP_ALLOWED_ORIGINS: "   ",
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.workspace, undefined);
  assert.equal(result.data.oauthIssuer, undefined);
  assert.equal(result.data.oauthJwksUrl, undefined);
  assert.equal(result.data.oauthBindingsFile, undefined);
  assert.equal(result.data.allowDirectPat, true);
  assert.equal(result.data.hasOAuth, false);
  assert.equal(result.data.port, 8081);
  assert.deepEqual(result.data.allowedOrigins, []);
});

test("fails fast on partial OAuth configuration even when KANBRIX_MCP_ALLOW_PAT=true", () => {
  const partialCases = [
    { KANBRIX_OAUTH_ISSUER: "https://id.example.com/" },
    { KANBRIX_OAUTH_JWKS_URL: "https://id.example.com/.well-known/jwks.json" },
    { KANBRIX_OAUTH_BINDINGS_FILE: "/run/secrets/kanbrix_oauth_bindings" },
    {
      KANBRIX_OAUTH_ISSUER: "https://id.example.com/",
      KANBRIX_OAUTH_JWKS_URL: "https://id.example.com/.well-known/jwks.json",
    },
  ];

  for (const partial of partialCases) {
    const result = parseHttpConfig({
      ...baseEnv,
      KANBRIX_MCP_ALLOW_PAT: "true",
      ...partial,
    });
    assert.equal(result.ok, false);
    assert.match(result.error, /Partial OAuth configuration/);
  }
});

test("rejects when neither full OAuth nor KANBRIX_MCP_ALLOW_PAT=true is set", () => {
  const result = parseHttpConfig({
    ...baseEnv,
    KANBRIX_MCP_ALLOW_PAT: "",
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /KANBRIX_MCP_ALLOW_PAT=true/);
});

test("accepts full OAuth configuration with empty optional vars", () => {
  const result = parseHttpConfig({
    ...baseEnv,
    KANBRIX_WORKSPACE: "",
    KANBRIX_OAUTH_ISSUER: "https://id.example.com/",
    KANBRIX_OAUTH_JWKS_URL: "https://id.example.com/.well-known/jwks.json",
    KANBRIX_OAUTH_BINDINGS_FILE: "/run/secrets/kanbrix_oauth_bindings",
    KANBRIX_MCP_ALLOW_PAT: "",
    KANBRIX_MCP_ALLOWED_ORIGINS: "https://a.example, https://b.example ",
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.hasOAuth, true);
  assert.equal(result.data.nativeOAuth, false);
  assert.equal(result.data.allowDirectPat, false);
  assert.deepEqual(result.data.allowedOrigins, ["https://a.example", "https://b.example"]);
});

test("accepts native SaaS OAuth mode without external OAuth settings", () => {
  const result = parseHttpConfig({
    ...baseEnv,
    KANBRIX_OAUTH_NATIVE: "true",
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.nativeOAuth, true);
  assert.equal(result.data.hasOAuth, false);
  assert.equal(result.data.allowDirectPat, false);
});
