"use client";

const KEY = "dhs_first_password_ticket";

/** For this tab only, and never in an address: whoever has the ticket can choose the password for 10 minutes. */
export function keepFirstPasswordTicket(ticket: string) {
  window.sessionStorage.setItem(KEY, ticket);
}

export function readFirstPasswordTicket() {
  return window.sessionStorage.getItem(KEY);
}

export function dropFirstPasswordTicket() {
  window.sessionStorage.removeItem(KEY);
}
