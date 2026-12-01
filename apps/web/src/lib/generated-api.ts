import createClient from "openapi-fetch";
import createQueryClient from "openapi-react-query";
import type {paths} from "./api-schema";
// Preferred client for new calls. Types come from api-schema.d.ts; after OpenAPI changes in
// apps/api run `npm run generate:api` (needs a running API) to refresh it. Newer endpoints
// (sessions, password reset, webhooks, automations) are still called through ./api until then.
export const typedFetch=createClient<paths>({credentials:"include"});
export const apiHooks=createQueryClient(typedFetch);
