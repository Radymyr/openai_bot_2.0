import { beforeEach, describe, expect, it, vi } from "vitest";

const startMock = vi.fn();
const onMock = vi.fn();
const useMock = vi.fn();
const handleUpdateMock = vi.fn();
const handleStartMock = vi.fn();
const handleMessageMock = vi.fn();
const saveBusinessConnectionOwnerMock = vi.fn();

vi.mock("../src/initializers.js", () => ({
  bot: {
    start: startMock,
    on: onMock,
    use: useMock,
    handleUpdate: handleUpdateMock,
  },
}));

vi.mock("../src/handlers/start-handler.js", () => ({
  handleStart: handleStartMock,
}));

vi.mock("../src/handlers/message-handler.js", () => ({
  handleMessage: handleMessageMock,
}));

vi.mock("../src/services/persona-service.js", () => ({
  saveBusinessConnectionOwner: saveBusinessConnectionOwnerMock,
}));

interface MockRes {
  statusCode: number;
  body: unknown;
  status: (code: number) => MockRes;
  json: (payload: unknown) => MockRes;
}

function createRes(): MockRes {
  return {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
}

describe("api/bot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("registers bot handlers on module load", async () => {
    vi.resetModules();
    await import("../api/bot.ts");

    expect(startMock).toHaveBeenCalledWith(expect.any(Function));
    expect(onMock).toHaveBeenCalledWith("message", expect.any(Function));
    expect(useMock).toHaveBeenCalledWith(expect.any(Function));
  });

  it("routes business_message updates to the message handler", async () => {
    vi.resetModules();
    await import("../api/bot.ts");

    const middleware = useMock.mock.calls[0][0];
    const nextMock = vi.fn();
    const businessMessage = {
      message_id: 1,
      date: 1700000000,
      business_connection_id: "business-1",
      chat: { id: 123, type: "private" },
      from: { id: 123, is_bot: false, first_name: "Test" },
      text: "привет",
    };
    const ctx = {
      update: {
        update_id: 1,
        business_message: businessMessage,
      },
      reply: vi.fn(),
    };

    await middleware(ctx, nextMock);

    expect(nextMock).not.toHaveBeenCalled();
    expect(handleMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        message: businessMessage,
        chat: businessMessage.chat,
        from: businessMessage.from,
      }),
    );
  });

  it("stores business connection owner mapping", async () => {
    vi.resetModules();
    await import("../api/bot.ts");

    const middleware = useMock.mock.calls[0][0];
    const nextMock = vi.fn();
    const ctx = {
      update: {
        update_id: 1,
        business_connection: {
          id: "business-1",
          user_chat_id: 275210708,
          is_enabled: true,
        },
      },
    };

    await middleware(ctx, nextMock);

    expect(nextMock).not.toHaveBeenCalled();
    expect(saveBusinessConnectionOwnerMock).toHaveBeenCalledWith(
      "business-1",
      275210708,
    );
    expect(handleMessageMock).not.toHaveBeenCalled();
  });

  it("returns 405 for non-POST requests", async () => {
    const { default: handler } = await import("../api/bot.ts");

    const req = { method: "GET", body: null };
    const res = createRes();

    await handler(req as never, res as never);

    expect(res.statusCode).toBe(405);
    expect(res.body).toEqual({ error: "Method Not Allowed" });
    expect(handleUpdateMock).not.toHaveBeenCalled();
  });

  it("returns ok=true for valid POST", async () => {
    const { default: handler } = await import("../api/bot.ts");
    handleUpdateMock.mockResolvedValueOnce(undefined);

    const req = { method: "POST", body: { update_id: 1 } };
    const res = createRes();

    await handler(req as never, res as never);

    expect(handleUpdateMock).toHaveBeenCalledWith({ update_id: 1 });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it("returns ok=false when update handling throws", async () => {
    const { default: handler } = await import("../api/bot.ts");
    handleUpdateMock.mockRejectedValueOnce(new Error("boom"));

    const req = { method: "POST", body: { update_id: 2 } };
    const res = createRes();

    await handler(req as never, res as never);

    expect(handleUpdateMock).toHaveBeenCalledWith({ update_id: 2 });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: false });
  });
});
