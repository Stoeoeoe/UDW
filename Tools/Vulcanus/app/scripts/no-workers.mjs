// The editor builds the rock in a worker; these pages build it directly and never start one.
export const noWorkers = {
  name: 'no-workers',
  setup(build) {
    build.onResolve({ filter: /\?worker$/ }, ({ path: imported }) => ({ path: imported, namespace: 'no-workers' }));
    build.onLoad({ filter: /.*/, namespace: 'no-workers' }, () => ({ contents: 'export default null;' }));
  },
};
