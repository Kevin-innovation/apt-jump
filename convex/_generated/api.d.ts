/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as achievements from "../achievements.js";
import type * as admin from "../admin.js";
import type * as auth from "../auth.js";
import type * as curation from "../curation.js";
import type * as daily from "../daily.js";
import type * as maps from "../maps.js";
import type * as maptimes from "../maptimes.js";
import type * as notifications from "../notifications.js";
import type * as picks from "../picks.js";
import type * as crons from "../crons.js";
import type * as profiles from "../profiles.js";
import type * as ranking from "../ranking.js";
import type * as rewards from "../rewards.js";
import type * as shop from "../shop.js";
import type * as signals from "../signals.js";
import type * as stats from "../stats.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  achievements: typeof achievements;
  admin: typeof admin;
  auth: typeof auth;
  daily: typeof daily;
  curation: typeof curation;
  maps: typeof maps;
  maptimes: typeof maptimes;
  notifications: typeof notifications;
  picks: typeof picks;
  signals: typeof signals;
  crons: typeof crons;
  profiles: typeof profiles;
  ranking: typeof ranking;
  rewards: typeof rewards;
  shop: typeof shop;
  stats: typeof stats;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPassword: import("../components/authPassword/_generated/component.js").ComponentApi<"authPassword">;
  authUsername: import("@convex-dev/auth/components/username/_generated/component.js").ComponentApi<"authUsername">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
