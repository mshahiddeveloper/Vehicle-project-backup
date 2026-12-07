import { beforeEach, describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ values: [] as unknown[], index: 0 }));
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useState: (initial: unknown) => {
      const index = hooks.index++;
      if (!(index in hooks.values)) hooks.values[index] = initial;
      return [hooks.values[index], (value: unknown) => { hooks.values[index] = value; }];
    },
  };
});

import { InternationalComingSoon } from '../src/components/InternationalComingSoon';
import { COUNTRIES, SUPPORTED_CURRENCIES } from '../src/data/countries';

function render() {
  hooks.index = 0;
  return InternationalComingSoon({
    country: COUNTRIES.find((c) => c.code === 'DE')!,
    currency: SUPPORTED_CURRENCIES[0],
    onBrowsePakistanInbound: vi.fn(),
  });
}

function nodes(element: any): any[] {
  if (!element || typeof element !== 'object') return [];
  return [element, ...Array.from([element.props?.children].flat(Infinity)).flatMap(nodes)];
}

describe('international partner form', () => {
  beforeEach(() => {
    hooks.values = [];
    vi.unstubAllGlobals();
  });

  it('accepts a custom city and only reports success after a successful server response', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: false, error: 'Server unavailable' }), { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    let tree = render();
    const inputs = nodes(tree).filter((node) => node.type === 'input');
    inputs.find((node) => node.props.placeholder?.includes('Klaus')).props.onChange({ target: { value: 'Test Partner' } });
    inputs.find((node) => node.props.placeholder?.includes('host@')).props.onChange({ target: { value: 'host@example.test' } });
    const citySelect = nodes(tree).find((node) => node.type === 'select');
    citySelect.props.onChange({ target: { value: '__other__' } });
    tree = render();
    await nodes(tree).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    tree = render();
    expect(nodes(tree).find((node) => node.props?.role === 'alert')?.props.children).toBe('Please complete all required fields.');
    expect(fetchMock).not.toHaveBeenCalled();
    nodes(tree).find((node) => node.props?.['aria-label'] === 'Other city').props.onChange({ target: { value: 'Potsdam' } });
    tree = render();
    await nodes(tree).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    tree = render();
    expect(nodes(tree).find((node) => node.props?.role === 'alert')?.props.children).toBe('Server unavailable');
    expect(nodes(tree).some((node) => node.type === 'form')).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).city).toBe('Potsdam');
    await nodes(tree).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} });
    tree = render();
    expect(nodes(tree).some((node) => node.type === 'form')).toBe(false);
    expect(nodes(tree).some((node) => node.props?.children === 'Pre-Registration Received!')).toBe(true);
  });
});
