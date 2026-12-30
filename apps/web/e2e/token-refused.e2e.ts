// This computer's host turns the page's token down (#2003). The page dials on, as a restarting host can refuse it once
// (#5578), and what it says meanwhile stays still: Open settings is the way out when the token really changed.
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "./fixtures.ts";

test.use({ serviceWorkers: "block" });

/** A host that answers 401 on /v1/hc, as for a wrong token, and opens /v1/e2ee, which takes none. */
async function refusingHost(): Promise<{
  readonly url: string;
  readonly dials: () => number;
  readonly server: Server;
}> {
  let dials = 0;
  const server = createServer().on("upgrade", (request, socket) => {
    if (request.url !== "/v1/e2ee") {
      dials += 1;
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return;
    }
    const key = `${request.headers["sec-websocket-key"] ?? ""}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`;
    const accept = createHash("sha1").update(key).digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.on("data", () => socket.end());
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const { port } = server.address() as AddressInfo;
  return { url: `ws://127.0.0.1:${port}/v1/hc`, dials: () => dials, server };
}

test("a refused token is dialed on, and Open settings keeps the keyboard through every try (#5578)", async ({
  page,
}) => {
  const host = await refusingHost();
  try {
    await page.addInitScript((loopbackUrl) => {
      const saved = JSON.parse(localStorage.getItem("doriface.connection") ?? "{}") as object;
      localStorage.setItem("doriface.connection", JSON.stringify({ ...saved, loopbackUrl }));
    }, host.url);
    await page.goto("/");
    const settings = page
      .getByRole("link", { name: "Open settings" })
      .or(page.getByRole("button", { name: "Open settings" }));
    await expect(page.getByText("no longer accepts this page's token")).toBeVisible();
    await settings.first().focus();
    const before = host.dials();
    await expect.poll(host.dials, { timeout: 15_000 }).toBeGreaterThan(before + 2);
    await expect(settings.first()).toBeFocused();
  } finally {
    host.server.closeAllConnections();
    host.server.close();
  }
});
