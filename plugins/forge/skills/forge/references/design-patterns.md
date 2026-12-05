# Design patterns — catalog for planning and review

The forge `developer` plans each change as **parts → forces → pattern** and then applies the plan. The forge `reviewer` checks that each pattern fits its force: a pattern is **missing** when a force is present and nothing handles it, and **over-engineered** when it adds indirection with no force behind it. The examples are TypeScript, React/Next.js and Node, but the ideas carry over to other languages.

## 1. How to use it

**Plain code is the default.** Most parts of most changes need no pattern. Reach for this catalog only when a part's force has a cost you can name today (the fit test below); when in doubt, write the plain version.

1. **Split the change into parts**, one responsibility each: a pure rule, a data mapping, a state flow, a side effect, a view, an endpoint.
2. **Name the forces on each part.** Ask:
   - What varies, and by what (type, mode, role, feature flag)?
   - What crosses a boundary (an external API, the DB, the server/client line, a third-party library)?
   - What gets created, and how many variants are there?
   - What has to stay decoupled (UI from rules, callers from storage)?
   - Which states and transitions exist?
   - What cuts across everything (logging, caching, auth, retry)?
3. **Look the signal up** in §2. If none of the forces is real, write plain code.
4. **Prefer the repo's own example.** Grep for how this repo already solves the same force, cite it as `file:line`, and copy its shape rather than the textbook form. The repo's conventions (`conventions.md`, `CLAUDE.md`/`AGENTS.md`, lint rules) always beat this catalog.
5. **Write the pattern map** (§4) in your report. Don't name patterns in code comments when the repo bans comments; the map belongs in the report.

**Fit test.** A pattern has to remove a cost that exists **now** and that you can name. Examples of such costs:
- the same branching duplicated in several places;
- an external shape leaking into the app;
- logic that can't be tested without mounting the UI;
- N edits for every new case;
- a hidden temporal coupling.

If you can't name the cost, the pattern is speculative: write plain code. "We might add more types later" is not a force. Two real variants plus a third that is clearly coming is one.

## 2. Catalog

Each entry gives four things:
- **Signal:** the force that calls for the pattern.
- **Shape:** what it looks like.
- **Don't when:** when it's over-engineering.
- **Smell:** what a reviewer sees when it's missing or misused.

### Behaviour variation

**Strategy / handler lookup map**
- **Signal:** behaviour varies by a key (type, mode, provider), and the same `switch` keeps growing.
- **Shape:**
  ```ts
  const exporters: Record<Format, (d: Doc) => Blob> = { pdf: toPdf, csv: toCsv, xlsx: toXlsx };
  const blob = exporters[format](doc);
  ```
- **Don't when:** there are 2 cases in one place that will never grow. A plain `if` is clearer.
- **Smell:** the same `switch(kind)` in 3+ files, or a new case means editing unrelated modules. Over-engineered: a strategy interface plus a registry class for a single function.

**Discriminated union + exhaustive check**
- **Signal:** a value has several shapes, and each shape needs its own handling. The compiler should flag a forgotten case.
- **Shape:**
  ```ts
  type Shape = { kind: 'rect'; w: number; h: number } | { kind: 'circle'; r: number };
  const area = (s: Shape): number => {
    switch (s.kind) { case 'rect': return s.w * s.h; case 'circle': return Math.PI * s.r ** 2;
      default: { const never: never = s; return never; } }
  };
  const labels = { rect: 'Rectangle', circle: 'Circle' } satisfies Record<Shape['kind'], string>;
  ```
- **Don't when:** the variants share every field. Then one type with an optional field is enough.
- **Smell:** optional fields that are "only set when type = X", `as` casts after a type check, or a `default:` that silently swallows new variants.

**Template method via a higher-order function**
- **Signal:** several flows share a skeleton (load → validate → save → notify), and only one or two steps differ.
- **Shape:**
  ```ts
  const makeImporter = <T>(parse: (raw: string) => T[], save: (rows: T[]) => Promise<void>) =>
    async (file: File) => { const rows = parse(await file.text()); await save(rows); return rows.length; };
  ```
- **Don't when:** there's one flow, or the "shared" skeleton differs in half of its steps.
- **Smell:** copy-pasted functions that differ in two lines. Over-engineered: an abstract base class with one subclass.

### State

**State machine / reducer**
- **Signal:** there are 3+ states with rules about which transitions are legal (idle → loading → success/error, draft → submitted → approved), or there are boolean combinations that should be impossible.
- **Shape:**
  ```ts
  type S = { s: 'idle' } | { s: 'saving' } | { s: 'error'; msg: string } | { s: 'saved'; at: string };
  type E = { t: 'save' } | { t: 'ok'; at: string } | { t: 'fail'; msg: string };
  const reduce = (st: S, e: E): S =>
    e.t === 'save' && st.s !== 'saving' ? { s: 'saving' } : e.t === 'ok' ? { s: 'saved', at: e.at }
    : e.t === 'fail' ? { s: 'error', msg: e.msg } : st;
  ```
- **Don't when:** the state is one boolean with no rules.
- **Smell:** `isLoading && isError` can both be true, several `useState`s that must change together, or a stuck "saving" state when an error path is missed.

### Creation

**Factory (function)**
- **Signal:** creating an object needs a decision (which variant) or defaults that must stay consistent across callers.
- **Shape:**
  ```ts
  const createItem = (kind: ItemKind, base: Partial<Item> = {}): Item => ({ ...DEFAULTS[kind], ...base, id: newId() });
  ```
- **Don't when:** an object literal at one call site would do.
- **Smell:** the same default set at 4 call sites that drift apart. Over-engineered: a `FactoryProvider` class wrapping `new X()`.

**Builder**
- **Signal:** many optional parts assembled step by step, with validation at the end (query builders, complex request bodies).
- **In TS this is rarely needed:** an options object plus a factory covers it.
- **Shape:**
  ```ts
  const q = query('items').where('type', '=', t).orderBy('name').limit(50).build();
  ```
- **Don't when:** almost always. Use an options object instead.
- **Smell:** a hand-written fluent builder for an object with 4 fields.

### Structure and boundaries

**Adapter / anti-corruption layer**
- **Signal:** an external API, SDK or backend DTO has a shape or naming you don't control, or that differs from the domain model.
- **Shape:**
  ```ts
  const toItem = (dto: ApiItemDto): Item => ({ id: dto.item_id, name: dto.display_name ?? '', widthMm: dto.w * 10 });
  export const fetchItems = async () => (await api.get<ApiItemDto[]>('/items')).map(toItem);
  ```
- **Don't when:** the external shape already is the domain shape and is stable. A pass-through mapper is noise.
- **Smell:** `snake_case` or API field names in components, unit conversions scattered around, or a backend rename that breaks the UI in 10 places.

**Facade**
- **Signal:** callers need a simple entry point into a subsystem with several moving parts (geometry, catalog, pricing).
- **Shape:**
  ```ts
  export const layoutService = { addItem, moveItem, validate };
  ```
  Callers never import the internals.
- **Don't when:** the facade just re-exports one module 1:1 (a pass-through layer).
- **Smell:** components importing 6 internal files of a module. Over-engineered: a facade that forwards every call unchanged.

**Decorator / middleware / higher-order function**
- **Signal:** a cross-cutting behaviour (logging, caching, retry, auth, timing) has to wrap many functions or handlers without editing them.
- **Shape:**
  ```ts
  const withAuth = (h: Handler): Handler => async (req) => (await session(req)) ? h(req) : unauthorized();
  export const POST = withAuth(withValidation(schema, createItem));
  ```
- **Don't when:** there's one function. Inline the check.
- **Smell:** the same auth/log/try-catch preamble pasted into each handler, or one handler missing it.

**Composite**
- **Signal:** a tree where leaves and groups are treated the same (layout groups, nested items, menus, filter groups).
- **Shape:**
  ```ts
  type Node = { kind: 'item'; w: number } | { kind: 'group'; children: Node[] };
  const width = (n: Node): number => n.kind === 'item' ? n.w : n.children.reduce((s, c) => s + width(c), 0);
  ```
- **Don't when:** the nesting is a fixed 2 levels. Flat typed arrays are simpler.
- **Smell:** separate `processItem` and `processGroup` functions that duplicate the traversal, or depth-limited copy-paste loops.

**Proxy (caching / lazy loading)**
- **Signal:** expensive or remote access that should be cached, loaded lazily or access-checked, without the callers noticing.
- **Shape:** `const getCatalog = memoize(fetchCatalog, { ttlMs: 60_000 })`, or the data library's cache (React Query / SWR).
- **Don't when:** the framework or data layer already caches it. Don't stack a second cache on top.
- **Smell:** hand-rolled `let cache` module globals next to a query library, or a stale cache with no invalidation.

### Communication

**Observer / pub-sub / store subscription**
- **Signal:** several independent consumers react to one change, and the producer must not know them.
- **Shape:**
  ```ts
  const unsubscribe = store.subscribe(s => s.selection, onSelectionChange);
  ```
  Or an event emitter with typed events.
- **Don't when:** there's one consumer. Call it directly.
- **Smell:** a producer importing and calling 4 consumers, or subscriptions that are never unsubscribed (a leak).

**Mediator (brief)**
- **Signal:** many peers coordinate (dialogs, panels and a toolbar affecting each other), so peer-to-peer calls form a mesh.
- **Shape:** one coordinator, such as a store slice or controller hook, owns the interaction rules. Peers only dispatch.
- **Don't when:** there are 2 peers.
- **Smell:** components holding refs to each other's setters.

**Command (undo/redo, queued or batched edits)**
- **Signal:** actions must be undone, replayed, queued offline, batched or audited.
- **Shape:**
  ```ts
  type Cmd = { do: () => void; undo: () => void; label: string };
  const run = (c: Cmd) => { c.do(); history.push(c); };
  ```
- **Don't when:** nothing needs undo, replay or batching.
- **Smell:** undo implemented by snapshot diffing in several places, or a batch edit that applies half of its changes on failure.

### Data and domain

**Repository / data-access module**
- **Signal:** storage access (DB, REST, local storage) is mixed into business logic or UI, or the same query appears in several places.
- **Shape:**
  ```ts
  export const itemsRepo = { byLayout: (id: LayoutId) => db.items.findMany({ where: { layoutId: id } }) };
  ```
- **Don't when:** the framework's data layer already is this (a query hook per resource). Don't wrap it again.
- **Smell:** SQL or fetch calls inside components or route handlers, or the same `where` clause copied around.

**Mapper / DTO**
- **Signal:** the transport shape differs from the domain shape in either direction (request bodies, responses, form values).
- **Shape:** `toDto(item): ItemDto` and `fromForm(values): ItemInput`, colocated with the boundary they serve.
- **Don't when:** the shapes are identical.
- **Smell:** form values posted raw to the API, or domain objects serialized with internal fields included.

**Value object**
- **Signal:** a primitive carries rules: a unit, a range, a format, or equality by value (money, dimensions in mm, date ranges, SKU).
- **Shape:**
  ```ts
  const mm = (n: number): Mm => { if (n < 0) throw new RangeError('negative size'); return n as Mm; };
  ```
- **Don't when:** the number really is just a number with no rules.
- **Smell:** `width * 10` conversions scattered around, cm and mm mixed, or the same range check in 3 places.

**Specification (composable predicates)**
- **Signal:** filtering or eligibility rules are combined in different ways in different places.
- **Shape:**
  ```ts
  const and = <T>(...ps: ((x: T) => boolean)[]) => (x: T) => ps.every(p => p(x));
  const eligible = and(isActive, hasSku, (i: Item) => i.widthMm <= maxW);
  ```
- **Don't when:** there's one fixed filter.
- **Smell:** long boolean expressions duplicated with slight differences between list, count and export.

**Null object / default**
- **Signal:** callers repeatedly check for "no value" and then do a neutral thing.
- **Shape:** `const NO_DISCOUNT: Discount = { apply: p => p }`, or `const EMPTY_FILTERS: Filters = {}`.
- **Don't when:** absence must be handled visibly (an error, an empty state the user should see).
- **Smell:** `if (x) x.do()` everywhere, or `?? {}` with different defaults at each site.

**Transaction script vs domain model**
- **Signal:** CRUD with few rules means a transaction script: one function per use case. Rich invariants shared across use cases mean a domain model.
- **Shape:**
  ```ts
  export async function renameLayout(id, name) { assertName(name); return repo.update(id, { name }); }
  ```
- **Don't when:** building entity classes with methods for plain CRUD.
- **Smell:** an anemic `Item` class with only getters next to services doing everything, or invariants re-checked in 5 handlers.

### Flow

**Pipeline / chain of responsibility**
- **Signal:** a sequence of transforms or validators, each able to stop the chain or pass on (import cleaning, request validation, price rules).
- **Shape:**
  ```ts
  const steps: Step[] = [trim, dedupe, validateSkus, applyDefaults];
  const out = steps.reduce((acc, step) => acc.ok ? step(acc.value) : acc, ok(input));
  ```
- **Don't when:** there are 2 fixed steps. Call them in order.
- **Smell:** one 200-line function doing every step, or steps reordered by copy-paste in two places.

**Dependency injection (parameters / React context)**
- **Signal:** a unit needs a collaborator that varies by environment (a clock, an API client, storage, feature flags) and must be testable without the world.
- **Shape:**
  ```ts
  export const makeSaver = (api: ApiClient, now = () => new Date()) => (item: Item) => api.put(item, now());
  ```
  In React, a provider for app-wide collaborators.
- **Don't when:** a DI container or framework is introduced for 3 functions. Parameters are enough.
- **Smell:** `jest.mock` of half the module tree to test a pure rule, or `new Date()`/`fetch` buried inside logic.

### Errors and async

**Result type vs exceptions**
- **Signal:** expected failures (validation, not found, conflict) that callers must handle mean a Result. Unexpected failures throw.
- **Shape:**
  ```ts
  type Result<T, E = string> = { ok: true; value: T } | { ok: false; error: E };
  ```
- **Don't when:** you're fighting the repo's established error convention. Follow it.
- **Smell:** `try/catch` used for control flow, errors swallowed into `console.error`, or a UI with no error state.

**Retry with backoff + idempotency keys**
- **Signal:** a transient failure on a network or remote call, where a retried write must not apply twice.
- **Shape:**
  ```ts
  await retry(() => api.post('/orders', body, { headers: { 'Idempotency-Key': key } }), { tries: 3, backoffMs: 250 });
  ```
- **Don't when:** the call isn't idempotent and there's no key, or the error is a 4xx.
- **Smell:** retries on every error code, duplicate records after a timeout, or unbounded retry loops.

**Optimistic update with rollback**
- **Signal:** the UI must feel instant for a likely-successful write.
- **Shape:** snapshot the previous state, apply locally, send, then restore the snapshot and show an error if the request fails. Use the query library's `onMutate`/`onError`.
- **Don't when:** the write fails often, or the server computes the result.
- **Smell:** optimistic state with no rollback, or a UI that shows success when the save failed.

**Debounce / throttle**
- **Signal:** high-frequency input (search, resize, drag, autosave) triggers expensive work or requests.
- **Shape:** `const search = useDebouncedCallback(q => refetch(q), 300)`
- **Don't when:** the action is a discrete click.
- **Smell:** a request per keystroke, or a debounced handler re-created every render, which resets the timer.

**Cancellation (AbortController)**
- **Signal:** a stale response can overwrite newer state (type-ahead, route change, unmount).
- **Shape:**
  ```ts
  useEffect(() => { const ac = new AbortController(); load(q, ac.signal).then(set); return () => ac.abort(); }, [q]);
  ```
- **Don't when:** the data library already cancels or dedupes.
- **Smell:** results arriving out of order, or a "set state on unmounted component" warning.

### React / UI

**Custom hook (logic out of components)**
- **Signal:** a component mixes data loading, derived state, effects and rendering, or the same logic is used in 2 components.
- **Shape:**
  ```ts
  const { items, add, remove, isSaving } = useHardwareList(layoutId);
  ```
  The component renders; the hook owns the logic and is tested alone.
- **Don't when:** you'd wrap a single `useState`.
- **Smell:** a 300-line component with 6 effects, or business rules testable only by rendering.

**Container / presentational split**
- **Signal:** a view must be reusable or testable with different data sources, or its rendering is complex enough to want stories or tests without fetching.
- **Shape:** `<ItemListView items={items} onSelect={select} />` is pure. A thin container wires `useItems()` to it.
- **Don't when:** the component is small and used once. A hook is enough.
- **Smell:** fetch calls inside deeply reused UI pieces.

**Compound components**
- **Signal:** a component with several coordinated parts whose layout callers arrange (Tabs, Menu, Wizard steps).
- **Shape:** `<Picker><Picker.Search /><Picker.List /><Picker.Footer /></Picker>`, sharing state through a private context.
- **Don't when:** the layout is fixed. Use props.
- **Smell:** prop explosion (`showFooter`, `footerLeft`, `footerRight`, `searchPlaceholder`, …).

**Provider / context**
- **Signal:** a value needed by many components at different depths that changes rarely (theme, current user, project id, services).
- **Shape:** `<ProjectProvider value={project}>`, read with `useProject()`. Keep the context narrow.
- **Don't when:** you're turning context into a global mutable store for fast-changing state (it re-renders everything), or replacing 1–2 levels of props.
- **Smell:** prop drilling through 4+ levels, or one giant AppContext that every component re-renders on.

**Controlled vs uncontrolled**
- **Signal:** the parent must read, validate or reset the value, which means controlled. A local value that's read on submit can be uncontrolled.
- **Shape:** `<Input value={v} onChange={setV} />` or `defaultValue` with a form library.
- **Don't when:** mixing both on the same input.
- **Smell:** the "changing an uncontrolled input to be controlled" warning, or state duplicated in parent and child that drifts.

**Render props**
- **Signal:** rarely needed. Use only to inject rendering into a library component that asks for it.
- **Shape:** `<Virtualized rowRenderer={(row) => <Row {...row} />} />`
- **Don't when:** a hook can share the logic, which is almost always.
- **Smell:** nested render-prop pyramids.

### TypeScript typing

**Branded types**
- **Signal:** primitives of the same base type that must not mix (`LayoutId` vs `ProjectId`, `Mm` vs `Cm`).
- **Shape:**
  ```ts
  type LayoutId = string & { readonly __brand: 'LayoutId' };
  ```
- **Don't when:** there's only one id type in the area.
- **Smell:** a function taking `(projectId: string, layoutId: string)` with the arguments swapped at a call site.

### Backend / API

**Service layer + validation at the boundary**
- **Signal:** route handlers contain business rules, or input is validated deep inside the logic.
- **Shape:**
  ```ts
  export async function POST(req: Request) {
    const input = CreateItem.parse(await req.json());
    return Response.json(await itemsService.create(session.user, input));
  }
  ```
  Parse with zod-style schemas once at the edge. Inside the service, trust the types.
- **Don't when:** the handler is truly trivial CRUD. A transaction script in the handler is fine if the repo does that.
- **Smell:** `if (!body.name)` checks scattered through services, authorization missing on a new endpoint, or the same validation copied in client and server without a shared schema.

## 3. Anti-patterns — what reviewers flag

| Anti-pattern | Looks like | Usual remedy |
|---|---|---|
| God component/module | 500+ lines; many reasons to change; mixed fetch, rules and render | custom hook + presentational split; move rules to pure modules |
| Shotgun surgery | one new case means edits in N files | Strategy map / discriminated union with an exhaustive record |
| Primitive obsession | `width: number` with unit rules everywhere; string ids mixed up | value object / branded type |
| Boolean-flag parameters | `save(item, true, false)` | separate functions, or an options object with named fields |
| Speculative generality | config, generics or plugin points with one caller | inline it; delete the unused paths |
| Single-implementation interface | `IItemService` with only `ItemService` | use the concrete module; add the abstraction with the second implementation |
| Pass-through layers | facade/service/repository each forwarding unchanged | remove the layers that add nothing |
| Stringly-typed status | `status === 'Done'` literals scattered | a union type plus a `satisfies Record` of labels |
| Duplicated switch over one union | the same `switch(kind)` in 3+ places | one handler map, or exhaustive records per concern |
| Effect-driven derived state | `useEffect(() => setTotal(sum(items)), [items])` | compute during render (`useMemo` only if the repo asks for it) |
| Prop drilling 4+ levels | props passed through untouched | narrow context, a composition (children) slot, or a store selector |
| Leaking external API shapes into UI | DTO field names and units in components | adapter/mapper at the boundary |

## 4. Templates

**Pattern map (the developer reports one row per part):**

```
part                         pattern                     why (the force it removes)                    where
-------------------------    -------------------------   -------------------------------------------   ---------------------------------
size rules per hardware kind  Strategy map                3 kinds, 2 switch sites growing per kind      src/…/hardware/sizeRules.ts:12
API item → domain item        Adapter                     snake_case DTO + cm→mm conversion leaking     src/…/api/items.ts:30
hardware panel state          Reducer (state machine)     idle/saving/error/saved with illegal combos   src/…/useHardwarePanel.ts:8
list rendering                plain component — none      no force: one view, no variants               src/…/HardwareList.tsx
```

Rules for the map:
- Every part has a row. "none — plain code" is a valid and frequent answer.
- Cite the repo example you copied (`file:line`) when one exists.

**Reviewer checklist for pattern fit:**

1. Is there a `switch`/`if` chain over the same key in 2+ places, or one that grows per case? Then a Strategy map or exhaustive union is missing.
2. Do external or DTO shapes or units appear beyond the boundary module? Then an Adapter/Mapper is missing.
3. Do several booleans or states change together, or can impossible combinations exist? Then a state machine/reducer is missing.
4. Is business logic testable only by rendering a component or calling a route? Then a custom hook, service or pure module is missing.
5. Is the same cross-cutting preamble (auth, validation, logging, retry) repeated in handlers? Then a decorator/middleware is missing, and check that no handler is missing it.
6. Over-engineering: an interface, factory, builder, registry, context or layer with a single implementation or caller and no named force is a KISS/YAGNI finding.
7. Was the repo's own established pattern ignored for a textbook one? Then the repo wins: flag it.
8. Do async writes lack an error/rollback path, cancellation of stale reads, or idempotency on retry? These are correctness findings, not style.
