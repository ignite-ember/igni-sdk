# cloud-spaces

A person can keep several cloud machines, called spaces, each on its own VM profile. This script lists yours and runs a prompt in one of them, with [`igni-client`](../../packages/igni-client/README.md#a-persons-spaces) in Python and in TypeScript.

- `spaces.py`: the Python script.
- `spaces.ts`: the same in TypeScript.

Sign in once with `igni login`, then name your igni server:

```sh
pip install igni-client
python examples/cloud-spaces/spaces.py https://igni.example.com                                  # list them
python examples/cloud-spaces/spaces.py https://igni.example.com "Release work" "Run the tests"   # prompt in one
```

```sh
npm run build                                   # the packages' dist
npx tsx examples/cloud-spaces/spaces.ts https://igni.example.com
npx tsx examples/cloud-spaces/spaces.ts https://igni.example.com "Release work" "Run the tests"
```

It prints your spaces, the default one marked, and then igni's answer:

```
* Default (Standard)
  Release work (Build box)

All 214 tests pass.
```

The script rejects any tool call that needs an approval, so an unattended run cannot do more than your policy already allows.
