import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const priceFormatters = {
  integer: new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }),
  cents: new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
};

const numberFormatters = {
  integer: new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }),
  cents: new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
};

export function formatPrice(price: number): string {
  const formatter = price % 1 === 0 ? priceFormatters.integer : priceFormatters.cents;
  return `$${formatter.format(price)}`;
}

export function formatNumber(num: number): string {
  const formatter = num % 1 === 0 ? numberFormatters.integer : numberFormatters.cents;
  return formatter.format(num);
}
