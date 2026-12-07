// The relay your Render service runs on. Override while developing with:
//   TYPELINK_RELAY_URL=wss://... npm run dev
export const RELAY_URL = process.env.TYPELINK_RELAY_URL ?? 'wss://keyboard-relay.onrender.com'
