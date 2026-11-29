declare module 'clipper2-wasm' {
  const factory: import('clipper2-wasm/dist/clipper2z').Clipper2ZFactoryFunction;
  export default factory;
}
declare module '*.wasm?url' {
  const url: string;
  export default url;
}
