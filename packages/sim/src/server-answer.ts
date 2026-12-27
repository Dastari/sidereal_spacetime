/**
 * Answers of the server to a question (a procedure). One that throws costs the server its whole
 * module instance, and everybody waits for the next one. So a refusal is an answer like any other.
 */
export const refusalAnswer = (why: string) => JSON.stringify({ refused: why });
/** What the server answered; a refusal is thrown here, where it costs nothing. */
export function readServerAnswer<T>(text: string): T {
  const answer = JSON.parse(text) as unknown;
  if (answer && typeof answer === "object" && "refused" in answer)
    throw new Error(String(answer.refused));
  return answer as T;
}
/** All that a player learns of a mistake inside the server. Its log has the rest. */
export const SERVER_FAULT = "The server could not do that";
