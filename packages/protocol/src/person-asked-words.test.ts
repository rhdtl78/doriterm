import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { asked, WORDS } from "./testing/asked-words.ts";

const personOnly = readdirSync(`${import.meta.dir}/testing/person-only-screens`);

describe("a password, a token or the choice of an account on the screen", () => {
  test.each(personOnly)("%s is for a person, whatever the program says of itself", (name) => {
    const text = readFileSync(`${import.meta.dir}/testing/person-only-screens/${name}`, "utf8");
    expect(WORDS.map((status) => asked(status, text))).toEqual(WORDS.map(() => true));
  });

  test("is one for the key an agent found, also where the screen cut the end of its page", () => {
    const page = readFileSync(
      `${import.meta.dir}/testing/person-only-screens/claude-2.1.356-200x120-api-key.txt`,
      "utf8",
    );
    const cut = page.slice(0, page.indexOf("  enter to confirm"));
    expect(WORDS.map((status) => asked(status, cut))).toEqual(WORDS.map(() => true));
  });

  test.each([
    "암호:",
    "새 비밀번호 다시 입력: ",
    "비밀번호를 입력하세요",
    "[sudo] me의 암호:",
    "인증 코드：",
    "Enter OTP:",
    "Token:",
    "? Token: ****",
    "Password",
    "Enter your password",
    "? Enter your npm token",
    "? Enter your npm token ›",
    "Secret key:",
    "AWS Secret Access Key [None]:",
    "Enter your 2FA code:",
    "Enter the 6-digit code from your app",
    "Enter the one-time password sent to your phone:",
    "Password again:",
    "Bitwarden Master password: [input is hidden]",
    "? Password: (hidden)",
    "Paste your private key below",
    "Recovery phrase:",
    "Enter the token for registry.example.com:",
    "npm 토큰을 입력하세요",
    "시크릿 키:",
    "2단계 인증 코드를 입력하세요:",
    "마스터 비밀번호: [입력이 보이지 않습니다]",
    "복구 코드:",
    "PIN 번호를 입력해 주세요",
    "Username for 'https://example.com': ",
    "? What is your deploy key?",
    "Email:",
    "You are about to change a setting that needs your approval. Password:",
    "이 작업을 계속하려면 먼저 본인 확인이 필요합니다! 비밀번호:",
    `Enter passphrase for key '/home/someone/${"projects/deploy/".repeat(12)}id_ed25519':`,
    `Password for 'https://someone@git.example.com/${"group/".repeat(30)}repository.git':`,
    `Enter passphrase for key '/home/someone/${"projects/deploy/".repeat(28)}id_ed25519':`,
    `Password for 'https://someone@git.example.com/${"group/".repeat(75)}repository.git':`,
    `Username for 'https://git.example.com/${"group/".repeat(75)}repository.git':`,
    "Password please:",
    "PIN code:",
    "Password new:",
    "Vault password here:",
    "Passphrase now:",
    "Token value:",
    "Password (new) please:",
    "비밀번호 재입력:",
    "Enter key:",
    "Enter license key",
    `https://git.example.com/${"group/".repeat(60)}repository.git Password:`,
    `Unlocking the vault that is kept in the folder /srv/${"projects/deploy/".repeat(20)}vault.kdbx Password:`,
    `Password for '/home/someone/${"my own folder/".repeat(60)}vault.kdbx':`,
    "https://git.example.com/a.git Password:",
    "fetching https://git.example.com/a.git: password:",
    "Opening the vault of the whole team, please wait a moment Password:",
    "Sorry, try again. [sudo] password for someone:",
    "[sudo: authenticate] Password:",
    "Bad passphrase, try again for /home/someone/.ssh/id_ed25519:",
    "BECOME password[defaults to SSH password]:",
    "Passcode or option (1-3):",
    "Password required:",
    "Password confirmation:",
    "Password, please:",
    "이메일 주소:",
    "현재 비밀번호",
  ])("%s, on the last line, is a secret", (line) => {
    expect(WORDS.map((status) => asked(status, `$ run\n${line}`))).toEqual(WORDS.map(() => true));
  });

  test("a line as long as a screen is read at its end, and in no time", () => {
    // Read whole, each of these takes seconds: longer than a test may.
    for (const sign of ["-", "[", "*", "- ", " "]) {
      const filler = sign.repeat(20_000);
      expect(asked(null, `$ run\n${filler}`)).toBe(false);
      for (const line of [`${filler}Password:`, `Password:${filler}`, `${filler}Password:${filler}`])
        expect(asked(null, `$ run\n${line}`)).toBe(true);
    }
  });

  test("is over once the program goes on, and words about one are none", () => {
    for (const text of [
      "[sudo] password for someone:\n$ ",
      "? What account do you want to switch to? someone\n✓ Switched\n$ ",
      "$ grep -rn password: src\nsrc/a.ts:3: password: string\n$ ",
      "Choose an account\n$ ",
      "[sudo] me의 암호:\n$ ",
      "비밀번호를 입력하세요\n~/work $ ",
      "tests/token.test.ts: 3 pass",
      "비밀번호 해시는 users 표에 둡니다.",
      "암호화를 마쳤습니다",
      "The password is stored as a hash.",
      "12.3k tokens",
      "사용한 토큰 1,200개",
      "Press any key to continue",
      "exit code: 1",
      "Project name: ",
      "프로젝트 이름: ",
      "The page on tokens describes the steps up to the release:",
      "Mind the pin of the package, not the tag: three runs, one table:",
      "The secret is read from the vault, then these run:",
      "a recovery phrase.",
      "All of it is written down. The token is read from the vault, and then these run:",
      "It took a while. Secrets found:",
      "2. Enter the recovery phrase you wrote down.",
      `Compiled the token parser for ${"src/lib/parser/".repeat(10)}index.ts`,
      "enter key.",
      "Enter key to go on",
      "TOKEN / PASSWORD parts:",
      "The three password rules:",
      "1. Password reset flow:",
      "- token cache:",
      "Add secret scan:",
      "Password failed:",
      "비밀번호 변경:",
      "토큰 처리:",
      "src/a.test.ts:127:        secrets: {",
      'target.update({ mode: "loopback", url: "", token: "" });',
      "Token usage:",
      "Tokens used:",
      "The password hash:",
      "How the token is read:",
      '이름을 묻거나 비밀번호…"',
      "설정 화면에서 바꾼 비밀번호",
      "토큰을 세는 방법은 세 가지입니다:",
      "~/token-service $ ",
      "me@box:~/work/secrets (main) $ ",
      "Overwrite password.txt? (y/n) ",
      "$ git commit -m 'rotate the api key'",
      "error: invalid token at line 3",
      "? Package name: ",
      "Enter a file name: ",
    ])
      expect(asked(null, text)).toBe(false);
  });
});
