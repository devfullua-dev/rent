/** Injection tokens. Constructors name them explicitly: no decorator metadata is emitted. */
export const DATABASE = Symbol('database')
export const CLOCK = Symbol('clock')
export const CACHE = Symbol('cache')
export const QUEUE = Symbol('queue')
export const CONFIG = Symbol('config')
export const LOGGER = Symbol('logger')
