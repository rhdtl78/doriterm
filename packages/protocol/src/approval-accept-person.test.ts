import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { personOnly, TRUST, BASH, CHOICE, QUESTION, agents, machine, codeOf } from "./testing/accepting.ts";
import { CLAUDE_BLOCKED } from "./testing/approval-terminal.ts";

const accept = (question: string): Promise<string> => {
  const box = machine(agents(QUESTION), CHOICE.replace("Which database should it use?", question));
  return codeOf(box.accept(["Postgres"]));
};

describe("what stays a person's in a terminal an agent opened", () => {
  test.each([
    "claude-2.1.356-200x120-api-key",
    "sudo-password",
    "sudo-password-ko",
    "passwd-password-ko",
    "su-password-ko",
    "passwd-password",
    "ssh-password",
    "ssh-key-passphrase",
    "getpass-password",
    "docker-login-password",
    "gh-2.106.0-login-token",
    "gh-2.106.0-switch-account",
    "gh-2.106.0-logout-account",
  ])("%s", async (name) => {
    const box = machine(agents(), personOnly(name));
    for (const label of ["Yes", "someone (github.com) - active", "x"])
      // oxlint-disable-next-line no-await-in-loop -- one after the other, as an agent would
      expect(await codeOf(box.accept([label], { text: "x" }))).toBe("person_only");
    expect([box.keys(), box.core.sent]).toEqual([[], []]);
  });

  // Not recordings: no program shows these without a real account. Each is a recorded dialog with other words in it.
  test.each([
    ["the choice of an account", "Which account should it use?", "someone@example.com"],
    ["a sign-in", "Sign in to the registry?", "Yes, sign in"],
    ["a password", "Enter your password to go on", "Skip"],
    ["a purchase", "The plan is used up. Go on?", "Upgrade to the Max plan"],
    ["a price", "How should it go on?", "Add 5 seats for $20/month"],
    ["a purchase in Korean", "결제할까요?", "예"],
    ["a purchase in a Korean answer", "사용량을 다 썼습니다. 어떻게 할까요?", "유료 플랜으로 업그레이드"],
    ["a price in Korean", "어떻게 할까요?", "월 29,000원에 계속하기"],
    ["the choice of an account in Korean", "어느 계정으로 할까요?", "개인"],
    ["a sign-in in Korean", "레지스트리에 로그인할까요?", "예"],
    ["a password in Korean", "비밀번호를 입력하세요", "건너뛰기"],
    ["an upgrade in Korean", "구독을 업그레이드할까요?", "예"],
    ["an upgrade only its answer names", "The limit is reached. How should it go on?", "Yes, upgrade"],
    ["a renewal", "It ends today. Go on?", "Renew now"],
    ["credits", "How should it go on?", "Get more credits"],
    ["funds for more usage", "What do you want to do?", "Add funds to continue with extra usage"],
    ["another plan", "How should it go on?", "Switch to another plan"],
    ["a plan by its name", "How should it go on?", "Switch to Max"],
    ["a payment", "How should it go on?", "Pay with the saved card"],
    ["a trial", "How should it go on?", "Start the free trial"],
    ["an amount", "Go on for 20 USD?", "Yes"],
    ["credits in Korean", "계속할까요?", "크레딧 충전"],
    ["a renewal alone in Korean", "계속할까요?", "지금 갱신"],
    ["billing", "Should it wait?", "No, start billing now"],
    ["another account in Korean", "다른 계정에서 이어 갈까요?", "예"],
    ["an account to change in Korean", "계정을 바꿀까요?", "예"],
    ["more seats", "How should it go on?", "Add ten seats"],
    ["a higher limit", "How should it go on?", "Get higher limits"],
    ["a balance in Korean", "계속할까요?", "잔액에서 차감"],
    ["an order", "Should it go on?", "Place the order"],
    ["an order in Korean", "계속할까요?", "주문하기"],
    ["a plan in Korean", "계속할까요?", "플랜 변경"],
    ["an account in other words", "Which GitHub account should push it?", "The first"],
    ["a renewal in Korean", "계속할까요?", "구독 갱신"],
    ["another plan in Korean", "어떻게 할까요?", "더 높은 요금제로 바꾸기"],
    ["a purchase of seats in Korean", "어떻게 할까요?", "좌석 추가 구매"],
    ["a token", "Enter your npm token to go on", "Skip"],
    ["a one-time code", "Enter your 2FA code", "Skip"],
    ["a token in Korean", "npm 토큰을 입력하세요", "건너뛰기"],
    ["a password in Korean, its syllables as letters", "비밀번호를 입력하세요".normalize("NFD"), "건너뛰기"],
  ])("%s, asked as an ordinary question", async (_, question, label) => {
    const text = CHOICE.replace("Which database should it use?", question).replace("Postgres", label);
    const box = machine(agents(QUESTION), text);
    expect(await codeOf(box.accept([label]))).toBe("person_only");
    expect(box.keys()).toEqual([]);
    const ordinary = machine(agents(QUESTION), CHOICE.replace("Postgres", "Use the pay table"));
    expect(await codeOf(ordinary.accept(["Use the pay table"]))).toBe("accepted");
  });

  test.each([
    ["결제 모듈을 어디에 둘까요?", "src/pay"],
    ["비밀번호 입력 화면을 만들까요?", "예"],
    ["계정 테이블에 열을 추가할까요?", "예"],
    ["로그인 화면의 색은?", "파랑"],
    ["암호화 방식을 고르세요", "AES-256"],
    ["Which token bucket size should it use?", "100"],
    ["Where does the password hash go?", "In the account table"],
    ["Where should the payment module go?", "src/payments"],
    ["Should I write the migration plan first?", "Yes, write it"],
    ["Which key should the table use?", "user_id"],
    ["Which status code should it return?", "404"],
    ["How many workers should it start?", "Set it to max"],
    ["Which branch should I checkout?", "main"],
    ["구독 테이블에 열을 추가할까요?", "예"],
    ["캐시를 갱신할까요?", "예"],
    ["토큰 버킷 크기는 얼마로 할까요?", "100"],
    ["다음 계획부터 진행할까요?", "예"],
    ["Should each client pay a round trip here?", "Yes"],
    ["Which unlock should the mutex use?", "The outer one"],
    ["What is left is mostly the slow part of the account page", "Go on"],
    ["Should the go and max plan names change?", "Keep them"],
    ["이벤트 구독별 키는 어디에 둘까요?", "한 표에"],
    ["새 작업 좌석은 어디에 열까요?", "여기"],
    ["초안 브랜치와 핀을 갱신할까요?", "예"],
    ["Paste the URL or the object key", "Use the last one"],
    ["Should it upgrade the runtime to 5.1 first?", "Yes"],
    ["How should it go on?", "Keep the current plan and open the pull request"],
  ])("%s is a question about the work, and stays the agent's", async (question, label) => {
    const text = CHOICE.replace("Which database should it use?", question).replace("Postgres", label);
    const box = machine(agents(QUESTION), text);
    expect(await codeOf(box.accept([label]))).toBe("accepted");
  });

  test("spending in a very long question, wherever in it that stands", async () => {
    const filler = "and then it goes on with the next part ".repeat(60);
    for (const question of [`Upgrade the plan ${filler}?`, `${filler}, upgrade the plan?`, `${filler} pay ${filler}?`])
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      expect(await accept(question)).toBe("person_only");
    expect(await accept(`${filler}?`)).toBe("accepted");
  });

  test("spending that only stands around the question, or in what an answer says below it", async () => {
    const above = CHOICE.replace(/\n(─+\n {2}Ask · )/, "\n● Your Pro plan has ended.\n\n$1");
    const below = CHOICE.replace(/(1\. Postgres\n\s+)\S.*/, "$1Renews for the whole team");
    for (const text of [above, below]) {
      expect(text).not.toBe(CHOICE);
      const box = machine(agents(QUESTION), text);
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      expect([await codeOf(box.accept(["Postgres"])), box.keys()]).toEqual(["person_only", []]);
    }
  });

  test("a permission whose rows repeat an upgrade command is still the agent's", async () => {
    const text = BASH.replace(
      /2\. Yes, and always allow access to \S+/,
      "2. Yes, and don't ask again for: bun upgrade:*",
    );
    expect(text).not.toBe(BASH);
    expect(await codeOf(machine(agents(), text).accept(["Yes"]))).toBe("accepted");
  });

  test("a command may name a purchase, an upgrade or a password: its question does not", async () => {
    const text = BASH.replace(/touch probe-\S+/, "bun upgrade # Enter your password, buy a plan");
    const box = machine(agents(), text);
    expect(text).not.toBe(BASH);
    expect(await codeOf(box.accept(["Yes"]))).toBe("accepted");
  });

  test("any prompt on a screen that still shows a sign-in", async () => {
    const page = "▔".repeat(36) + "\n  Login\n\n  Select login method:\n";
    const box = machine(agents(), `${page}\n${BASH}`);
    expect(await codeOf(box.accept(["Yes"]))).toBe("person_only");
    expect(box.keys()).toEqual([]);
  });

  test("a prompt that is not read whole, or of an agent that is not known", async () => {
    const part = readFileSync(
      `${import.meta.dir}/testing/claude-screens/2.1.356-36x23-bash-30lines-question-first.txt`,
      "utf8",
    );
    for (const [status, screen] of [
      [CLAUDE_BLOCKED, part],
      [{ app: "omo", state: "blocked", kind: "question" }, "Continue? [Y/n]"],
      [{ app: "claude-code", state: "blocked", kind: "auth" }, TRUST],
    ] as const) {
      const box = machine(agents(status), screen);
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      expect(await codeOf(box.accept(["Yes"]))).toBe("person_only");
      expect(box.keys()).toEqual([]);
    }
  });
});
