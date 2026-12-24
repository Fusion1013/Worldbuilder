// The starter types a world doesn't have yet, as one undoable step: from the types editor and the start page.
import { STARTER_SCHEMAS, TYPES_FOLDER, type Mutation, type Vault } from "@worldbuilder/core";

export const missingStarters = (vault: Vault): string[] => Object.keys(STARTER_SCHEMAS).filter((t) => !vault.schemas.has(t));
export const addStarterTypes = (types: string[]): Mutation[] => types.map((t) => ({ kind: "create", path: `${TYPES_FOLDER}/${t}.yaml`, text: STARTER_SCHEMAS[t] }));
