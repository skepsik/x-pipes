# x-pipes

## 0.2.0

### Minor Changes

- 708b2b1: `g.node()` and `.then()` accept an optional second argument that can check the action input (`in`) and output (`out`). Each check is a Standard Schema V1 object or a synchronous function. A successful check keeps the original value, including the same object reference.
  
  `ActionOptions` is the type of that second argument. `CheckResult` is the verdict returned by a synchronous check function. A failed `in` check, or a final `out` mismatch with no `invalidOut()` edge, rejects the run with `PipeValidationError`.
  
  `retryOut` counts additional attempts after the first. Only after those retries are exhausted does an output mismatch pass the action input and the check diagnostics to `invalidOut()`, or reject the run with `PipeValidationError` when that edge is omitted.
  
  Direct calls without options still work. Replace `actions.map(g.node)` with `actions.map(action => g.node(action))`. Passing the method directly gives `Array.map` the element index as the second argument, which is now the options object.
  
  Extracted signatures, including `Parameters`, may change. Third-party implementations of `Source`, `Node`, and `Pipe` may need to support the new overloads and a return value that provides `invalidOut()` when `out` is set.
