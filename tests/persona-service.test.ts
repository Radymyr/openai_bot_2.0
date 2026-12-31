import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnyMessageCtx } from "../src/types/guards.js";

const redisGetMock = vi.fn();
const redisSetMock = vi.fn();
const redisDelMock = vi.fn();
const getChatMemberMock = vi.fn();
const safeReplyMock = vi.fn();

vi.mock("../src/initializers.js", () => ({
  bot: {
    telegram: {
      getChatMember: getChatMemberMock,
    },
  },
  client: {
    get: redisGetMock,
    set: redisSetMock,
    del: redisDelMock,
  },
}));

vi.mock("../src/utils.js", () => ({
  safeReply: safeReplyMock,
}));

function createTextCtx(
  text: string,
  fromId = 275210708,
  chatType: "private" | "group" = "private",
): AnyMessageCtx {
  return {
    chat: { id: fromId, type: chatType },
    from: { id: fromId, is_bot: false, first_name: "Owner" },
    message: {
      message_id: 1,
      date: 1700000000,
      chat: { id: fromId, type: chatType },
      from: { id: fromId, is_bot: false, first_name: "Owner" },
      text,
    },
  } as unknown as AnyMessageCtx;
}

describe("persona-service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lets a user set bot dm style in private chat", async () => {
    const { handleOwnerPersonaCommand } = await import(
      "../src/services/persona-service.js"
    );

    const handled = await handleOwnerPersonaCommand(
      createTextCtx("/setbotstyle отвечай сухо", 111),
      "275210708",
    );

    expect(handled).toBe(true);
    expect(redisSetMock).toHaveBeenCalledWith(
      "persona:botdm:111",
      "отвечай сухо",
    );
    expect(safeReplyMock).toHaveBeenCalledWith(
      expect.anything(),
      "Ок, обновила стиль личного чата с ботом.",
    );
  });

  it("lets a user set auto style in private chat", async () => {
    const { handleOwnerPersonaCommand } = await import(
      "../src/services/persona-service.js"
    );

    const handled = await handleOwnerPersonaCommand(
      createTextCtx("/setautostyle отвечай как я", 111),
      "275210708",
    );

    expect(handled).toBe(true);
    expect(redisSetMock).toHaveBeenCalledWith(
      "persona:auto:111",
      "отвечай как я",
    );
    expect(safeReplyMock).toHaveBeenCalledWith(
      expect.anything(),
      "Ок, обновила стиль автоответов.",
    );
  });

  it("lets owner set group style by chat id", async () => {
    const { handleOwnerPersonaCommand } = await import(
      "../src/services/persona-service.js"
    );

    const handled = await handleOwnerPersonaCommand(
      createTextCtx("/setgroupstyle -100123 отвечай дерзко"),
      "275210708",
    );

    expect(handled).toBe(true);
    expect(redisSetMock).toHaveBeenCalledWith(
      "persona:group:-100123",
      "отвечай дерзко",
    );
    expect(safeReplyMock).toHaveBeenCalledWith(
      expect.anything(),
      "Ок, обновила стиль группы -100123.",
    );
  });

  it("lets group admin set group style by chat id", async () => {
    const { handleOwnerPersonaCommand } = await import(
      "../src/services/persona-service.js"
    );
    getChatMemberMock.mockResolvedValueOnce({ status: "administrator" });

    const handled = await handleOwnerPersonaCommand(
      createTextCtx("/setgroupstyle -100123 отвечай как админ", 111),
      "275210708",
    );

    expect(handled).toBe(true);
    expect(getChatMemberMock).toHaveBeenCalledWith("-100123", 111);
    expect(redisSetMock).toHaveBeenCalledWith(
      "persona:group:-100123",
      "отвечай как админ",
    );
  });

  it("rejects group style changes from non-admins", async () => {
    const { handleOwnerPersonaCommand } = await import(
      "../src/services/persona-service.js"
    );
    getChatMemberMock.mockResolvedValueOnce({ status: "member" });

    const handled = await handleOwnerPersonaCommand(
      createTextCtx("/setgroupstyle -100123 отвечай иначе", 111),
      "275210708",
    );

    expect(handled).toBe(true);
    expect(redisSetMock).not.toHaveBeenCalled();
    expect(safeReplyMock).toHaveBeenCalledWith(
      expect.anything(),
      "Стиль группы может менять только владелец бота или администратор этой группы.",
    );
  });

  it("shows chat id in a group", async () => {
    const { handleOwnerPersonaCommand } = await import(
      "../src/services/persona-service.js"
    );

    const handled = await handleOwnerPersonaCommand(
      createTextCtx("/chatid", 275210708, "group"),
      "275210708",
    );

    expect(handled).toBe(true);
    expect(safeReplyMock).toHaveBeenCalledWith(
      expect.anything(),
      "ID этого чата: 275210708",
    );
  });
});
