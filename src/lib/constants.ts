export const APP_NAME = "Smart Entry";

// D6, D16: Paraguay defaults. PYG has exponent 0 (price_minor = whole guaraníes).
export const DEFAULT_FORMAT_LOCALE = "es-PY";
export const DEFAULT_TIMEZONE = "America/Asuncion";
export const DEFAULT_CURRENCY = "PYG";

// 2.9 / ORD-13: the open-order limits create_order enforces, per event, over the open statuses
// (pending_payment and proof_submitted). The IP number is generous on purpose — CGNAT puts
// whole neighborhoods behind one address in Paraguay. The database's migration header
// (supabase/migrations/20261129120000_open_order_limits.sql) must carry the same numbers:
// open-order-limits-sql.test.ts pins both sides to one truth.
export const OPEN_ORDERS_EMAIL_LIMIT = 3;
export const OPEN_ORDERS_PHONE_LIMIT = 3;
export const OPEN_ORDERS_IP_LIMIT = 10;

