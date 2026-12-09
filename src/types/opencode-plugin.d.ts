// Shim mínimo para typecheck cuando no está instalado @opencode/plugin.
declare module "@opencode/plugin" {
  export const Plugin: {
    define(plugin: any): any
  }
}
