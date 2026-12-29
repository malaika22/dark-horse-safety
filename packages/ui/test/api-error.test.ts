import { ApiClient, ApiError } from "../../api-client/src";

// Here because this is where the front end's tests run.
const answer = (status: number, body: unknown) => () => Promise.resolve(new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
const failed = async (reply: () => Promise<Response>, method: "get" | "post" = "get") => {
  global.fetch = reply as typeof fetch;
  return (await new ApiClient({ baseUrl: "https://api.example.com" })[method]("/forms").catch((error: unknown) => error)) as ApiError;
};
const PLAIN = "This can't be shown right now. Try again in a few minutes.";

describe("the message of a failed call", () => {
  it("is in plain words when the server is older than the page, and not read as a missing record", async () => {
    const error = await failed(answer(404, { error: { code: "NOT_FOUND", message: "Cannot GET /forms?customerId=1" } }));
    expect(error).toBeInstanceOf(ApiError);
    expect([error.status, error.message]).toEqual([503, PLAIN]);
  });

  it("is in plain words for a server error, a page that is not JSON, and no answer at all", async () => {
    expect((await failed(answer(500, { error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred" } }))).message).toBe(PLAIN);
    expect((await failed(answer(502, "<html>Bad Gateway</html>"))).message).toBe(PLAIN);
    expect((await failed(() => Promise.reject(new TypeError("Failed to fetch")))).message).toBe(PLAIN);
    expect((await failed(answer(500, {}), "post")).message).toBe("This can't be done right now. Try again in a few minutes.");
  });

  it("stays as the API wrote it for people, with its status and code", async () => {
    const error = await failed(answer(404, { error: { code: "NOT_FOUND", message: "Form not found" } }));
    expect([error.status, error.code, error.message]).toEqual([404, "NOT_FOUND", "Form not found"]);
    expect((await failed(answer(409, { error: { code: "FORMS_NOT_FILED", message: "No forms are filed for 1 yet, so it can't be approved." } }), "post")).message).toBe(
      "No forms are filed for 1 yet, so it can't be approved.",
    );
  });

  it("leaves a call the page stopped alone", async () => {
    const stopped = new DOMException("stopped", "AbortError");
    expect(await failed(() => Promise.reject(stopped))).toBe(stopped);
  });
});
