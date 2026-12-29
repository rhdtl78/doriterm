/**
 * Raise it with a change to the endpoint that a client would miss on an older one. A worker never
 * moves to a tree of a lower generation, which a client of an older SDK installs; a tree from
 * before this file has none. Read as text from the other tree, so it stays one plain number.
 * 2: the worker looks at a terminal before it types (#5546).
 */
export const TREE_GENERATION = 2;
