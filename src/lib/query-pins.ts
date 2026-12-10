import {
  addPinnedQueryNoteFn,
  fetchPinnedQueryItemsFn,
  pinQueryMessageFn,
  unpinQueryMessageFn,
  updatePinnedQueryHeaderFn,
} from "@/lib/query-pins.functions";
import type { PinnedQueryItem } from "@/lib/query-pins-rules";

export async function fetchPinnedQueryItems(): Promise<PinnedQueryItem[]> {
  return fetchPinnedQueryItemsFn();
}

export async function pinQueryMessage(messageId: string, header = ""): Promise<PinnedQueryItem[]> {
  return pinQueryMessageFn({ data: { messageId, header } });
}

export async function addPinnedQueryNote(
  body: string,
  header = "",
): Promise<{ items: PinnedQueryItem[]; messageId: string }> {
  return addPinnedQueryNoteFn({ data: { body, header } });
}

export async function updatePinnedQueryHeader(
  messageId: string,
  header: string,
): Promise<PinnedQueryItem[]> {
  return updatePinnedQueryHeaderFn({ data: { messageId, header } });
}

export async function unpinQueryMessage(messageId: string): Promise<PinnedQueryItem[]> {
  return unpinQueryMessageFn({ data: { messageId } });
}
