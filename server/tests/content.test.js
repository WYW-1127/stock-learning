// 内容读取单测:术语表 / 课程列表 / 单篇课程 / 非法课程 id 防目录穿越(只读仓库 content/)
import { describe, it, expect } from 'vitest';
import { getTerms, listLessons, getLesson } from '../src/content.js';

describe('getTerms(术语表)', () => {
  it('返回术语数组,每条含 id/term/explain 且 id 唯一', () => {
    const terms = getTerms();
    expect(Array.isArray(terms)).toBe(true);
    expect(terms.length).toBeGreaterThan(0);
    for (const t of terms) {
      expect(typeof t.id).toBe('string');
      expect(t.id.length).toBeGreaterThan(0);
      expect(typeof t.term).toBe('string');
      expect(t.term.length).toBeGreaterThan(0);
      expect(typeof t.explain).toBe('string');
      expect(t.explain.length).toBeGreaterThan(0);
    }
    const ids = terms.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('listLessons(课程列表)', () => {
  it('返回课程数组,id 为合法 slug,标题非空且不含 markdown # 前缀', () => {
    const lessons = listLessons();
    expect(Array.isArray(lessons)).toBe(true);
    expect(lessons.length).toBeGreaterThan(0);
    for (const l of lessons) {
      expect(l.id).toMatch(/^[a-z0-9-]+$/);
      expect(typeof l.title).toBe('string');
      expect(l.title.length).toBeGreaterThan(0);
      expect(l.title.startsWith('#')).toBe(false);
    }
    const ids = lessons.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('getLesson(单篇课程)', () => {
  it('存在的课程返回 id/title/markdown,标题取首行去 #', () => {
    const { id, title } = listLessons()[0];
    const lesson = getLesson(id);
    expect(lesson.id).toBe(id);
    expect(lesson.title).toBe(title);
    expect(lesson.markdown.startsWith('# ')).toBe(true);
    expect(lesson.markdown).toContain(title);
  });

  it('不存在的合法 id 返回 null', () => {
    expect(getLesson('no-such-lesson')).toBeNull();
  });

  it.each([
    '../terms',
    '../../etc/passwd',
    '..\\terms',
    'lessons/01-what-is-stock',
    '01-what-is-stock.md',
    'UPPER-CASE',
    '',
    null,
    undefined,
  ])('非法 id %s 返回 null(防目录穿越)', (bad) => {
    expect(getLesson(bad)).toBeNull();
  });
});
