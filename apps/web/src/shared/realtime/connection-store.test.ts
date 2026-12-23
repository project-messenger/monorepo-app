import { afterEach, describe, expect, it } from "vitest";

import { useConnectionStore } from "./connection-store";

describe("useConnectionStore", () => {
  afterEach(() => {
    useConnectionStore.setState({ status: "offline" });
  });

  it("имеет начальное состояние offline", () => {
    expect(useConnectionStore.getState().status).toBe("offline");
  });

  it("позволяет изменять состояние соединения", () => {
    const { setStatus } = useConnectionStore.getState();

    setStatus("connecting");
    expect(useConnectionStore.getState().status).toBe("connecting");

    setStatus("connected");
    expect(useConnectionStore.getState().status).toBe("connected");

    setStatus("reconnecting");
    expect(useConnectionStore.getState().status).toBe("reconnecting");

    setStatus("offline");
    expect(useConnectionStore.getState().status).toBe("offline");
  });
});
