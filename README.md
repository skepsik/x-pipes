# x-pipes

Type-safe graph orchestration for TypeScript.

Define workflows with branching and cycles as graphs of ordinary functions. Each action declares its own input and output types. Edges connect actions and determine what runs next.

- **Type-safe transitions** — TypeScript checks that each edge produces a value its destination accepts.
- **Branching and cycles** — narrow types in each branch and revisit nodes without losing type safety.
- **Edge-level mapping** — adapt data between actions without changing their signatures.
- **Local data flow** — pass values directly between actions without requiring shared graph state.

Powered by XState.

## Install

Node.js 22 or later is required. Enable `"strict": true` in `compilerOptions`.

```sh
npm install x-pipes
```

x-pipes ships as an ES module.

## Quick start

Trim a string and count the length of what remains.

```ts
import { pipe } from 'x-pipes'

const g = pipe<string, number>()

const count = g.node(({ text }: { text: string }) => text.length)
count.end()

g.then(async text => text.trim())
  .map(text => ({ text }))
  .to(count)

const graph = g.compile()

console.log(await graph.start('  hello  ')) // 5
console.log(await graph.start(' world '))   // 5
```

`pipe<string, number>()` sets the graph input and output types. `.then()` creates an action node and awaits its result. Here the result is a string, but `count` expects an object. If you omit `.map()`, TypeScript rejects the connection.

```ts
g.then(async text => text.trim())
  .to(count) // Type error: count expects { text: string }, got string
```

`.map(text => ({ text }))` wraps the string in the object that `count` expects. The transform runs on the edge without creating a node or awaiting its result.

`count.end()` sends the count to the graph output. It can be declared before any edge comes in. Execution order comes from the edges.

## Branching and cycles

The author gets two attempts. If the second review still asks for changes, the request goes to an operator.

```mermaid
flowchart TD
    A[Request] --> B[Write an answer]
    B --> C[Review the answer]
    C -->|Accepted| D[Save the answer]
    C -->|Notes, first attempt| B
    C -->|Notes, second attempt| E[Hand off to an operator]
    D --> F[Output]
    E --> F
```

### Define the actions

```ts
import { pipe } from 'x-pipes'

type Task = { question: string; attempt: number; feedback?: string }
type Draft = Task & { answer: string }
type Review =
  | { kind: 'accepted'; question: string; answer: string }
  | { kind: 'revision'; question: string; attempt: number; feedback: string }

function compose(task: Task): Draft {
  const hasLink = task.question === 'Where is the order?' && task.feedback === 'Add a link'
  return { ...task, answer: hasLink ? 'Order status: /orders' : 'Open your account' }
}

function review({ answer, question, attempt }: Draft): Review {
  if (answer.includes('/orders')) return { kind: 'accepted', question, answer }
  return { kind: 'revision', question, attempt, feedback: 'Add a link' }
}

const answers: string[] = []
const queue: string[] = []
```

### Connect the graph

```ts
const g = pipe<string, 'saved' | 'queued'>()
const write = g.node(compose)
const save = g.node((answer: string) => {
  answers.push(answer)
  return 'saved' as const
})
const escalate = g.node((result: Review) => {
  queue.push(result.question)
  return 'queued' as const
})

g.map(question => ({ question, attempt: 1 })).to(write)

write.then(review)
  .branchBy('kind')
  .case('accepted')
    .map(result => result.answer)
    .to(save)
  .case('revision')
    .when(result => result.attempt < 2)
    .map(({ question, attempt, feedback }) => ({
      question, attempt: attempt + 1, feedback,
    }))
    .to(write)
  .otherwise()
    .to(escalate)

save.end()
escalate.end()
```

`.branchBy('kind')` narrows `Review` in each case. The `accepted` case sends the answer to `save`. On the first revision, the edge increments `attempt` and returns the task with feedback to `write`. On the second revision, `.when()` returns `false`, so `.otherwise()` routes the review to `escalate`. The fallback retains the full `Review` type.

### Run the graph

```ts
const graph = g.compile()
console.log(await graph.start('Where is the order?')) // "saved"
console.log(await graph.start('How do I return it?')) // "queued"
```

## Action checks

`g.node()` and `.then()` accept an optional second argument. `ActionOptions` is the type of that object. It can set `in`, `out`, or both. `retryOut` is available together with `out` and counts extra attempts after the first.

```ts
import { pipe } from 'x-pipes'
import { z } from 'zod'

const g = pipe<string, number>()

const count = g.node((text: string) => text.length, {
  in: z.string().min(1),
  out: z.number().gt(3),
  retryOut: 1,
})

count
  .invalidOut()
  .map(({ input, diagnostics }) => {
    console.log(input, diagnostics)
    return 0
  })
  .end()

count.end()

g.map(text => text.trim()).to(count)

const graph = g.compile()

console.log(await graph.start('  hello  ')) // 5
console.log(await graph.start('  hi  '))    // 0
```

`in` and `out` accept a Standard Schema V1 object, such as a Zod schema, or a synchronous function that returns `CheckResult`. A successful check keeps the original value, including the same object reference. The schema's parsed `value` is not passed on.

`in` runs after the incoming mappers and before the action. A mismatch rejects the run with `PipeValidationError`. `out` runs after the action succeeds and before the usual continuation, including `.branchBy()`. Each extra attempt from `retryOut` calls the action again with the same input. After the last failed `out` check, `invalidOut()` receives `{ input, diagnostics }` when that edge is open. Otherwise the run rejects with `PipeValidationError`. Call `invalidOut()` as the first connector on the action output.

## API

| Call | Effect |
| --- | --- |
| `pipe<In, Out>()` | Creates a graph builder with the specified input and output types. |
| `g.node(action, options?)` | Declares a node that several edges can enter. The optional second argument can check the action input and output. |
| `.then(action, options?)` | Connects the current edge to a new action and awaits its result. Use `g.node()` to declare an action that other edges can also enter. The optional second argument can check the action input and output. |
| `.invalidOut()` | Opens a separate edge after the last failed `out` check, once the extra `retryOut` attempts are exhausted. With `retryOut` omitted or `0`, this is the first failed `out` check. The edge value is `{ input, diagnostics }`. Available only when `out` is set, and only as the first connector on that action output. |
| `.map(fn)` | Transforms the value on the current edge. Passes the result on as is, including promises. |
| `.to(node)` | Sends the edge to a node of the same graph. |
| `.end()` | Sends the value to the graph output. |
| `.fail()` | Ends the run with `PipeFailure`. The edge value is `cause`. |
| `.branchBy(path)` | Branches on the output of `g.node()` or `.then()`, after any `.map()` calls. |
| `.case(literal)` | Opens an arm for one discriminant literal and narrows the value. |
| `.when(fn)` / `.andWhen(fn)` | Adds a synchronous predicate. The first `false` rejects the arm. |
| `.otherwise()` | Handles every value that no arm took. Close it with `.to()`, `.end()`, or `.fail()`. |
| `.exhaustive()` | Closes the branch. TypeScript requires an arm for every literal. |
| `g.compile()` | Validates the graph, closes the builder, and returns an executable graph definition. |
| `graph.start(input)` | Starts a separate run and returns `Promise<Awaited<Out>>`. |

### Branch paths and coverage

Use `.branchBy('kind')` for a top-level field or `.branchBy('common.kind')` for a nested field. Every member of the union must have all the fields along the path. For example, `.case('ready')` on `common.kind` narrows `common` while preserving other fields on the outer object.

`.exhaustive()` checks literal coverage at compile time. Cases with predicates count toward coverage. For example, the second revision matches the `revision` literal but fails the attempt check. If no arm accepts a value, a branch closed with `.exhaustive()` rejects the run with `PipeRoutingError`. Use `.otherwise()` to handle values that match no arm.

## Execution and errors

`compile()` throws synchronously when the assembly is incomplete. `start()` returns a promise even when every action returns a plain value. An exception thrown by an action, mapper, predicate, or check rejects that promise with the original reason.

`PipeFailure`, `PipeRoutingError`, `PipeValidationError`, and `PipeEngineError` extend `PipeError`. A failed `in` check, or a final `out` mismatch with no `invalidOut()` edge, rejects the run with `PipeValidationError`. `boundary` is `'in'` or `'out'`, and `cause` holds the check diagnostics. An internal XState failure is wrapped in `PipeEngineError` with the original failure as its `cause`.

## Compatibility

During initial development (0.x), minor releases may include breaking changes. These are documented in the release notes.

Starting with 1.0.0, minor releases preserve the behavior and types of calls that match the previously declared signatures. Public functions may gain optional parameters.

## License

[MIT](./LICENSE). Copyright (c) 2026 skepsik.
