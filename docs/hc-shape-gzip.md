# HC reply structure compression (transport 1.17)

## Negotiation

The client offers `"gzShape":1` on a session's HC stream (including the implicit default), and this is on by default for everyone between updated peers: no setting turns it on. A supporting host echoes it only for this offer. A host turns it off with `--no-shape-gzip`: it then neither echoes a client's offer nor offers `"gzShape":1` itself when it dials. The exact numeric value must be present in both authenticated handshake lines. Pairing, early bytes, other streams and both mixed-version directions use the existing format. LAN hints still have to fit the handshake line. There is no relay capability or additional message.

This feature affects only host-to-client transport records. Client input, including a paste, never enters a compressor, marker parser, new queue or timer. A resumed session retains the negotiated mode and replays the same sealed records. A fresh connection starts with no agreement.

## Before sealing one record

Leave raw replies below 1,024 bytes alone. The sender may encode a complete HC channel-zero DATA frame containing a JSON reply. Never wait for more input, span frames, or compress a terminal channel. Use a fresh gzip member per eligible frame. Choose the compressed form only when the whole representation is smaller.

The gzip input may contain **only** public structure: object and array delimiters, colon, comma, approved literal protocol field names (the fixed vocabulary in `packages/crypto/src/hc-shape.ts`), and zero markers. Quoted string values, numbers, unknown keys, other scalar values and the original HC header stay outside the dictionary in an opaque literal column. Do not compress an entire JSON response or terminal output, even with a new context for each frame: one response can contain both credentials and untrusted text. This design does not hide lengths, schema shape or traffic timing.

## Receiving an authenticated record

An empty record or a record not starting with `ff` is raw. The host escapes a raw leading `ff` as `ff 00`, reducing the input chunk by one if needed. Decode `ff 00` once only. `ff 01` carries, in order:

1. Original frame size, unsigned 16-bit little endian.
2. Gzip member size, unsigned 16-bit little endian.
3. One gzip member with no optional header fields.
4. Uncompressed literals in order. Each has a nonzero unsigned 16-bit little-endian byte count followed by exactly that many bytes.

Expand the syntax. Copy nonzero syntax bytes directly; for each zero copy the next literal. Reject unknown tags, inconsistent lengths, incomplete literals, trailing literals and output larger than one transport record (65,519 bytes). A packed form must be smaller than the original. Limit the member to 4,096 bytes and its declared expansion to the smaller of the original size and 64 times the member size. Use a fixed output buffer with one overflow sentinel and reject any mismatch. Do not allocate directly from a gzip trailer. Reject failures through the existing invalid-record close path; never retry as plaintext.
