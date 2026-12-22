"use client";

import React from "react";

const SEARCH_DEBOUNCE_MS = 500;

export function useDebouncedSearch(searchValue: string, onSearchChange: ((searchValue: string) => void) | undefined) {
  const [localSearchValue, setLocalSearchValue] = React.useState(searchValue);
  const [isSearching, setIsSearching] = React.useState(false);

  const debounceRef = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  React.useEffect(() => {
    setLocalSearchValue(searchValue);
    setIsSearching(false);
  }, [searchValue]);

  const handleSearchChange = (value: string) => {
    setLocalSearchValue(value);

    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }

    if (value !== searchValue) {
      setIsSearching(true);

      debounceRef.current = setTimeout(() => {
        onSearchChange?.(value);
      }, SEARCH_DEBOUNCE_MS);
    }
  };

  React.useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, []);

  return { localSearchValue, isSearching, handleSearchChange };
}
