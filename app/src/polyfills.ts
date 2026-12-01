// Polyfills for older WebKit / Safari 17.5 (iPadOS 17.5) and environments lacking modern ECMAScript globals

if (typeof (globalThis as any).Iterator === 'undefined') {
  try {
    const proto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())) || {};
    function Iterator() {}
    (Iterator as any).prototype = proto;
    (globalThis as any).Iterator = Iterator;
  } catch {
    (globalThis as any).Iterator = function Iterator() {};
  }
}

if (typeof (Promise as any).withResolvers === 'undefined') {
  (Promise as any).withResolvers = function () {
    let resolve: any, reject: any;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

export {};
