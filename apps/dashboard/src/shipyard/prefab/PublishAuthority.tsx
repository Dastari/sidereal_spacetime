/**
 * Signed-in construction workspace actions for a prefab publication. Same sign-in,
 * connection session, expected-revision and operation-id pattern as the layout
 * retired layout editor; reducers validate and commit, the dashboard only asks.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { User } from "oidc-client-ts";
import { compileConstruction } from "@sidereal/sim/construction-transactions";
import { createConnectionSession } from "@sidereal/net/connection-session";
import { connectConstruction } from "@sidereal/net/construction";
import type { DbConnection } from "@sidereal/net/generated";
import {
  authoringAuth,
  loadAuthoringAccount,
  refreshAuthoringToken,
  usableAuthoringSession,
} from "../../authoring/auth";
import { uuid } from "../../editor/uuid";
import { workspaceDraft } from "./workspace-dressing";
import type { PrefabPublication } from "./publish";

export default function PublishAuthority({
  publication,
  name,
  revision,
}: {
  publication: PrefabPublication;
  name: string;
  revision: number;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [connection, setConnection] = useState<DbConnection | null>(null);
  const [status, setStatus] = useState("signed out");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [busy, setBusy] = useState(false);
  const [serial, setSerial] = useState(0);
  const pending = useRef<{ request: string; operationId: string } | null>(null);
  const session = useRef<ReturnType<
    typeof createConnectionSession<DbConnection>
  > | null>(null);
  const authenticated = usableAuthoringSession(user);

  useEffect(() => {
    let live = true;
    const loaded = (u: User) => {
      if (live) setUser(usableAuthoringSession(u) ? u : null);
    };
    const removed = () => {
      if (live) setUser(null);
    };
    loadAuthoringAccount()
      .then((u) => live && setUser(usableAuthoringSession(u) ? u : null))
      .catch((e) => setError(String(e)));
    const events = authoringAuth().events;
    events.addUserLoaded(loaded);
    events.addUserUnloaded(removed);
    events.addAccessTokenExpired(removed);
    events.addSilentRenewError(removed);
    events.addUserSignedOut(removed);
    return () => {
      live = false;
      events.removeUserLoaded(loaded);
      events.removeUserUnloaded(removed);
      events.removeAccessTokenExpired(removed);
      events.removeSilentRenewError(removed);
      events.removeUserSignedOut(removed);
    };
  }, []);
  useEffect(() => {
    if (!authenticated) {
      setConnection(null);
      setStatus("signed out");
      return;
    }
    let live = true;
    const active = createConnectionSession(
      connectConstruction,
      setConnection,
      (s, e) => {
        setStatus(s);
        if (e) setError(e);
        else if (s === "ready") setError("");
      },
      () => setSerial((n) => n + 1),
      {
        kind: "oidc",
        token: user!.id_token!,
        refreshToken: (currentToken) =>
          refreshAuthoringToken(authoringAuth(), currentToken),
        onAuthExpired: (reason) => {
          if (!live) return;
          setError(reason);
          setUser(null);
        },
      },
    );
    session.current = active;
    return () => {
      live = false;
      active.dispose();
      session.current = null;
    };
  }, [authenticated]);
  useEffect(() => {
    if (usableAuthoringSession(user))
      session.current?.authenticate({
        kind: "oidc",
        token: user.id_token!,
        refreshToken: (currentToken) =>
          refreshAuthoringToken(authoringAuth(), currentToken),
        onAuthExpired: (reason) => {
          setError(reason);
          setUser(null);
        },
      });
  }, [user?.id_token]);

  void serial;
  const grants = connection
    ? [...connection.db.ownConstructionGrants.iter()]
    : [];
  const drafts = connection
    ? [...connection.db.ownConstructionDrafts.iter()].filter(
        (d) => d.workspaceId === workspace,
      )
    : [];
  const blueprints = connection
    ? [...connection.db.ownConstructionBlueprints.iter()].filter(
        (b) => b.workspaceId === workspace,
      )
    : [];
  const remote = drafts.find((d) => d.id === publication.draftId);
  const draft = useMemo(
    () =>
      workspaceDraft(
        publication.documentJson,
        remote?.documentJson,
        publication.edited,
      ),
    [publication.documentJson, remote?.documentJson, publication.edited],
  );
  const allowed = (cap: string) =>
    status === "ready" &&
    !!connection?.isActive &&
    grants.some(
      (g) => g.workspaceId === workspace && g.capability === cap && !g.revoked,
    );
  useEffect(() => {
    if (workspace) return;
    const g = grants.find((x) => !x.revoked);
    if (g) setWorkspace(g.workspaceId);
  }, [serial, workspace, grants]);

  const operation = (request: unknown[]) => {
    const key = JSON.stringify(request, (_, v) =>
      typeof v === "bigint" ? v.toString() : v,
    );
    if (!pending.current || pending.current.request !== key)
      pending.current = { request: key, operationId: uuid() };
    return pending.current.operationId;
  };
  const run = async (label: string, action: () => Promise<void>) => {
    if (status !== "ready" || !connection?.isActive) {
      setError("Connection is not ready. Wait for reconnection.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      pending.current = null;
      setNotice(label);
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(
      `Saved ${name} revision ${revision} to workspace ${workspace}`,
      async () => {
        const expectedRevision = remote?.revision ?? 0n;
        const args = {
          workspaceId: workspace,
          draftId: publication.draftId,
          expectedRevision,
        };
        if (draft.operation) {
          const operationJson = JSON.stringify(draft.operation);
          await connection!.reducers.applyShipDraftOperation({
            ...args,
            operationJson,
            operationId: operation(["room", args, operationJson]),
          });
        } else {
          const request = { ...args, documentJson: draft.documentJson };
          await connection!.reducers.saveConstructionDraft({
            ...request,
            operationId: operation(["save", request]),
          });
        }
      },
    );
  const publish = () =>
    run(
      `Published ${name} revision ${revision} as an immutable blueprint`,
      async () => {
        const local = compileConstruction(draft.documentJson);
        if (!remote || remote.sha256 !== local.sha256)
          throw Error(
            "Save this exact document to the workspace before publishing",
          );
        const args = {
          workspaceId: workspace,
          draftId: publication.draftId,
          expectedRevision: remote.revision,
        };
        await connection!.reducers.publishConstructionBlueprint({
          ...args,
          operationId: operation(["publish", args]),
        });
      },
    );
  const spawn = (
    blueprintId: string,
    expectedSha256: string,
    sourceDeckId: string,
  ) =>
    run("Review instance requested", async () => {
      const args = { blueprintId, expectedSha256, sourceDeckId };
      await connection!.reducers.spawnConstructionBlueprint({
        ...args,
        operationId: operation(["spawn", args]),
      });
    });

  if (!user)
    return (
      <div className="pf-authority">
        <p>
          Sign in with a Shipyard authoring account. Workspace access is granted
          by an administrator; ship ownership grants none.
        </p>
        <button
          onClick={() => {
            if (location.origin !== import.meta.env.VITE_AUTH_ORIGIN) {
              location.href = `${import.meta.env.VITE_AUTH_ORIGIN}/shipyard/prefabs`;
              return;
            }
            void authoringAuth()
              .signinRedirect()
              .catch((e) => setError(String(e)));
          }}
        >
          Sign in to Shipyard
        </button>
        {error && <p className="pf-error">{error}</p>}
      </div>
    );
  return (
    <div className="pf-authority">
      <p>
        {user.profile.preferred_username ??
          user.profile.name ??
          "Signed-in account"}
        , connection {status}.
      </p>
      <label className="pf-field">
        <span>Workspace id</span>
        <input
          value={workspace}
          onChange={(e) => setWorkspace(e.target.value.trim())}
          aria-label="Construction workspace"
        />
      </label>
      <p className="layout-note">
        Draft {publication.draftId}
        {remote
          ? `, workspace revision ${String(remote.revision)}`
          : ", not yet in this workspace"}
        .
      </p>
      {draft.replacing && (
        <p role="alert">
          Saving replaces these workspace lists with this draft’s contents.{" "}
          {draft.replacing.join(" · ")}
        </p>
      )}
      {draft.retained && (
        <p className="layout-note">
          Includes {draft.retained.furnishings} installed furnishings and{" "}
          {draft.retained.routes} service routes from this workspace.
        </p>
      )}
      {draft.operation && (
        <p className="layout-note">
          Only the décor choice for {draft.operation.roomId} will change.
        </p>
      )}
      <div className="pf-row">
        <button
          disabled={busy || !workspace || !allowed("draft.write")}
          onClick={() => void save()}
        >
          Save workspace draft
        </button>
        <button
          className="layout-primary"
          disabled={
            busy ||
            !remote ||
            !allowed("blueprint.publish") ||
            !allowed("draft.read")
          }
          onClick={() => void publish()}
        >
          Publish immutable blueprint
        </button>
      </div>
      {!grants.some((g) => !g.revoked) && status === "ready" && (
        <p className="layout-note">
          No workspace grant on this account. An administrator must grant
          access.
        </p>
      )}
      {blueprints.map((b) => {
        let label = b.id;
        let deck = "";
        try {
          const c = JSON.parse(b.canonical);
          label = c.layout?.name ?? b.id;
          deck = c.layout?.playableDeckId ?? "";
        } catch {
          /* Show the id when the canonical form is not a layout wrapper. */
        }
        return (
          <div key={b.id} className="pf-blueprint-row">
            <span>
              {label} <small>{b.sha256.slice(0, 12)}</small>
            </span>
            <button
              disabled={busy || !deck || !allowed("instance.spawn")}
              onClick={() => void spawn(b.id, b.sha256, deck)}
            >
              Spawn review instance
            </button>
          </div>
        );
      })}
      {notice && <p className="pf-ok">{notice}</p>}
      {error && (
        <p className="pf-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="pf-link"
        onClick={() =>
          void authoringAuth()
            .signoutRedirect()
            .catch((e) => setError(String(e)))
        }
      >
        Sign out
      </button>
    </div>
  );
}
