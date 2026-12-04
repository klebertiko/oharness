"use client";
import { createContext, useContext } from "react";

const ListColumnContext = createContext(false);

/** True only while the persistent list column (not the hover peek) is mounted. */
export const ListColumnProvider = ListColumnContext.Provider;
export const useListColumn = () => useContext(ListColumnContext);
