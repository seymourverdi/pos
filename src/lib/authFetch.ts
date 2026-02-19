export function authFetch(input: RequestInfo, init?: RequestInit) {
  const token =
    typeof window !== "undefined"
      ? localStorage.getItem("pos_token")
      : null;

  return fetch(input, {
    ...init,
    headers: {
      ...(init?.headers || {}),
      Authorization: token ? `Bearer ${token}` : "",
      "Content-Type": "application/json",
    },
  });
}
