# Third-party source

The package's Apache-2.0 license does not replace the licenses of incorporated third-party code.
Installed npm dependencies retain their own license files and notices.

## node-html-markdown

`src/react-native/node-html-markdown/` contains Nekori's existing adaptation of
[node-html-markdown](https://github.com/crosstype/node-html-markdown), identified as version 2.0.0
in the application's existing shipped-library inventory. The upstream package identifies its
author as Ron S. and declares the MIT license in its
[package metadata](https://github.com/crosstype/node-html-markdown/blob/master/package.json).
The adaptation uses htmlparser2/domhandler in the headless runtime. Moving this source into
`@nekori/api` preserves that attribution and license; it does not relicense the upstream work.

MIT permission terms:

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute,
sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT
NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
