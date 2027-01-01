type BusyListener = () => void;

let cartOpen = false;
let checkoutBusy = false;
const listeners = new Set<BusyListener>();

export function setPosCartOpen(open: boolean): void {
  cartOpen = open;
  notify();
}

export function setPosCheckoutBusy(busy: boolean): void {
  checkoutBusy = busy;
  notify();
}

export function isPosBusy(): boolean {
  return cartOpen || checkoutBusy;
}

export function subscribePosBusy(listener: BusyListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {
  for (const listener of listeners) listener();
}
