# fumetto

Educational comic strip and page editor for React. Demo: https://lofcz.github.io/fumetto/

## Install

```bash
bun add fumetto
```

## Usage

```ts
import { mountFumetto } from "fumetto";
import "fumetto/embed.css";

const { controller, destroy } = mountFumetto(container, { locale: "en" });
```

## Development

```bash
bun install && bun run dev
```

## License

MIT. See [LICENSE](./LICENSE).
