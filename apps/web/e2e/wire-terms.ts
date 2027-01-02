/** What only the wire knows, and no person should read when the host cannot be reached. */
export const WIRE_TERMS = /\(\d{4}\)|socket|handshake|relay|closed with/i;
