import DefaultShaper from '@fontkit-source/opentype/shapers/DefaultShaper';

export function choose(script) {
  const scripts = Array.isArray(script) ? script : [script];
  if (scripts.some(value => value != null && !['DFLT', 'latn', 'grek', 'cyrl'].includes(value))) {
    throw new Error('Unsupported font script in the fixed Roboto profile');
  }
  return DefaultShaper;
}
