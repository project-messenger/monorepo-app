import { Search } from "@/shared/ui/search";

/** Поиск по личной переписке. */
function DirectMessageSearch() {
  return (
    <Search
      placeholder="Поиск в диалоге"
      aria-label="Поиск в диалоге"
      shortcut={null}
      disabled
    />
  );
}

export { DirectMessageSearch };
