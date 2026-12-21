// Consistency checks on the notion graph, run before every build.
//
// The `implies`, `implied_by` and `conditions` frontmatter fields are kept by
// hand on each notion page, so an edge can be added on one side only. This
// reads the frontmatter of notions, transforms and quizzes and reports every
// inconsistency. The frontmatter uses a fixed flat format, parsed with the same
// line-based approach as the acronym loader in astro.config.mjs.

import fs from 'node:fs';
import path from 'node:path';

function frontmatter(file) {
  const body = fs.readFileSync(file, 'utf8');
  const match = body.match(/^---\n([\s\S]*?)\n---/);
  return match ? match[1] : '';
}

function stringField(fm, key) {
  const m = fm.match(new RegExp(`^${key}:\\s*"(.*)"\\s*$`, 'm'));
  return m ? m[1] : undefined;
}

function listField(fm, key) {
  const m = fm.match(new RegExp(`^${key}:\\s*\\[(.*)\\]\\s*$`, 'm'));
  if (!m) return [];
  return [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
}

// `conditions:` followed by indented `Target: "condition"` lines.
function mapField(fm, key) {
  const lines = fm.split('\n');
  const start = lines.findIndex((l) => l.trim() === `${key}:`);
  const out = {};
  if (start < 0) return out;
  for (const line of lines.slice(start + 1)) {
    const m = line.match(/^\s+([^:\s]+):\s*"(.*)"\s*$/);
    if (!m) break;
    out[m[1]] = m[2];
  }
  return out;
}

function mdxFiles(dir) {
  return fs.readdirSync(dir).filter((n) => n.endsWith('.mdx')).map((n) => path.join(dir, n));
}

export function checkGraph(root = '.') {
  const errors = [];
  const contentDir = path.join(root, 'src/content');

  const notions = mdxFiles(path.join(contentDir, 'notions')).map((file) => {
    const fm = frontmatter(file);
    return {
      file: path.relative(root, file),
      slug: path.basename(file, '.mdx'),
      acronym: stringField(fm, 'acronym'),
      implies: listField(fm, 'implies'),
      impliedBy: listField(fm, 'implied_by'),
      conditions: mapField(fm, 'conditions'),
    };
  });

  const byAcronym = new Map();
  for (const n of notions) {
    if (!n.acronym) errors.push(`${n.file}: missing acronym`);
    else if (byAcronym.has(n.acronym)) errors.push(`${n.file}: duplicate acronym ${n.acronym}`);
    else byAcronym.set(n.acronym, n);
  }

  for (const n of notions) {
    for (const t of n.implies) {
      const target = byAcronym.get(t);
      if (t === n.acronym) errors.push(`${n.file}: ${t} implies itself`);
      if (!target) errors.push(`${n.file}: implies unknown notion ${t}`);
      else if (!target.impliedBy.includes(n.acronym)) {
        errors.push(`${target.file}: implied_by is missing ${n.acronym} (${n.acronym} implies ${t})`);
      }
    }
    for (const s of n.impliedBy) {
      const source = byAcronym.get(s);
      if (!source) errors.push(`${n.file}: implied_by unknown notion ${s}`);
      else if (!source.implies.includes(n.acronym)) {
        errors.push(`${source.file}: implies is missing ${n.acronym} (${n.acronym} lists it in implied_by)`);
      }
    }
    for (const t of Object.keys(n.conditions)) {
      if (!n.implies.includes(t)) errors.push(`${n.file}: condition on ${t}, which is not in implies`);
    }
    for (const t of new Set(n.implies)) {
      if (n.implies.indexOf(t) !== n.implies.lastIndexOf(t)) errors.push(`${n.file}: ${t} listed twice in implies`);
    }
  }

  // A cycle of implications would make its notions equivalent, which the
  // taxonomy records as a single node.
  const state = new Map();
  const visit = (a, trail) => {
    if (state.get(a) === 'done') return;
    if (state.get(a) === 'open') {
      errors.push(`implication cycle: ${[...trail.slice(trail.indexOf(a)), a].join(' -> ')}`);
      return;
    }
    state.set(a, 'open');
    for (const t of byAcronym.get(a)?.implies ?? []) if (byAcronym.has(t)) visit(t, [...trail, a]);
    state.set(a, 'done');
  };
  for (const a of byAcronym.keys()) visit(a, []);

  for (const file of mdxFiles(path.join(contentDir, 'transforms'))) {
    const fm = frontmatter(file);
    const rel = path.relative(root, file);
    for (const a of [...listField(fm, 'from'), stringField(fm, 'to')]) {
      if (a && !byAcronym.has(a)) errors.push(`${rel}: unknown notion ${a}`);
    }
  }

  const slugs = new Set(notions.map((n) => n.slug));
  for (const file of mdxFiles(path.join(contentDir, 'quiz'))) {
    const related = stringField(frontmatter(file), 'relatedNotion');
    if (related && !slugs.has(related)) {
      errors.push(`${path.relative(root, file)}: relatedNotion ${related} is not a notion page`);
    }
  }

  return errors;
}

// `node src/lib/check-graph.mjs` runs the checks on their own.
if (import.meta.url === `file://${process.argv[1]}`) {
  const errors = checkGraph();
  for (const e of errors) console.error(e);
  console.log(errors.length === 0 ? 'Notion graph is consistent.' : `${errors.length} graph error(s).`);
  process.exit(errors.length === 0 ? 0 : 1);
}
