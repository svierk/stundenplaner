import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast, useToast } from "./use-toast";

describe("messages", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    // Removes the message of the test, because all components share the messages
    const { result } = renderHook(() => useToast());
    act(() => {
      result.current.dismiss();
      vi.runAllTimers();
    });
    vi.useRealTimers();
  });

  const show = (title: string) => {
    let message!: ReturnType<typeof toast>;
    act(() => {
      message = toast({ title });
    });
    return message;
  };

  it("shows only the latest message", () => {
    const { result } = renderHook(() => useToast());
    show("Erste");
    show("Zweite");
    expect(result.current.toasts).toMatchObject([{ title: "Zweite", open: true }]);
  });

  it("changes a message that is already shown", () => {
    const { result } = renderHook(() => useToast());
    const { id, update } = show("Wird gespeichert");
    act(() => update({ id, title: "Gespeichert" }));
    expect(result.current.toasts).toMatchObject([{ id, title: "Gespeichert", open: true }]);
  });

  it("closes a message first and removes it afterwards", () => {
    const { result } = renderHook(() => useToast());
    const { id, dismiss } = show("Gespeichert");
    act(dismiss);
    act(dismiss); // a second time has no effect
    expect(result.current.toasts).toMatchObject([{ id, open: false }]);
    act(() => vi.runAllTimers());
    expect(result.current.toasts).toEqual([]);
  });

  it("closes the message if the user does so", () => {
    const { result } = renderHook(() => useToast());
    show("Gespeichert");
    act(() => result.current.toasts[0].onOpenChange?.(true));
    expect(result.current.toasts[0].open).toBe(true);
    act(() => result.current.toasts[0].onOpenChange?.(false));
    expect(result.current.toasts[0].open).toBe(false);
  });

  it("does not remove a newer message", () => {
    const { result } = renderHook(() => useToast());
    act(show("Erste").dismiss);
    show("Zweite");
    act(() => vi.runAllTimers());
    expect(result.current.toasts).toMatchObject([{ title: "Zweite", open: true }]);
  });
});
