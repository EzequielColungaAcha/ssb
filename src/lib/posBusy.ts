type BusyListener = () => void;

let cartOpen = false;
let checkoutBusy = false;
const listeners = new Set<BusyListener>();

export function setPosBusyState(state: {
  cartOpen: boolean;
  checkoutBusy: boolean;
}): void {
  const nextCart = state.cartOpen;
  const nextCheckout = state.checkoutBusy;
  if (cartOpen === nextCart && checkoutBusy === nextCheckout) return;
  cartOpen = nextCart;
  checkoutBusy = nextCheckout;
  notify();
}

export function isPosBusy(): boolean {
  return cartOpen || checkoutBusy;
}

export function isPosCheckoutBusy(): boolean {
  return checkoutBusy;
}

export function isPosCartOpen(): boolean {
  return cartOpen;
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
