import { describe, expect, test } from "bun:test";
import { asked, WORDS } from "./testing/asked-words.ts";

describe("the words around a secret on the last line", () => {
  test.each([
    "비밀번호 설정:",
    "새 비밀번호 설정:",
    "비밀번호 재설정:",
    "비밀번호 재설정 코드:",
    "비밀번호 변경 코드:",
    "비밀번호 초기화 코드:",
    "Password reset code:",
    "Password change code:",
    "Password reset PIN:",
    "Password change key:",
    "OTP sent to +821012345678:",
    "Token given to you:",
    "OTP via SMS:",
    "Token in hex:",
    "Password expired. New password:",
    "Error: invalid password. Password:",
    "Login failed. Token:",
    "open: secret:",
    "error: Bad passphrase, try again:",
    "npm error: please paste your token:",
    "please wait while the vault of the team is opened for you password:",
    `Password for ${"some words ".repeat(110)}: (hidden)`,
  ])("%s asks for one", (line) => {
    expect(WORDS.map((status) => asked(status, `$ run\n${line}`))).toEqual(WORDS.map(() => true));
  });

  test.each([
    "Password reset:",
    "Password change:",
    "Token cache key:",
    "비밀번호 처리:",
    "SyntaxError: Unexpected token at line 3:",
    "Error: invalid token:",
    "Error: invalid password:",
    "error: missing API key:",
    "src/a.ts:12: token:",
    "src/a.py:12:5: password:",
    "me@box: ~/token ›",
    "me@box: ~/passwords ›",
    "오류: 잘못된 토큰:",
  ])("%s is a heading, a report or a shell, and takes keys", (line) => {
    expect(asked(null, `$ run\n${line}`)).toBe(false);
  });
});
