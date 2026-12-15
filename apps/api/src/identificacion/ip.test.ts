import { describe, expect, it } from 'vitest';
import { agruparIp } from './ip.js';

describe('agruparIp', () => {
  it('deja una IPv4 tal cual, también mapeada en IPv6', () => {
    expect(agruparIp('198.51.100.7')).toBe('198.51.100.7');
    expect(agruparIp('::ffff:198.51.100.7')).toBe('198.51.100.7');
    expect(agruparIp('::FFFF:198.51.100.7')).toBe('198.51.100.7');
    expect(agruparIp('::ffff:c633:6407')).toBe('198.51.100.7');
  });

  it('reduce una IPv6 a su red /64', () => {
    const red = '2001:0db8:0001:0002::/64';
    expect(agruparIp('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(red);
    expect(agruparIp('2001:db8:1:2::1')).toBe(red);
    expect(agruparIp('2001:DB8:1:2:ffff::')).toBe(red);
    expect(agruparIp('2001:db8:1:2::1%eth0')).toBe(red);
    expect(agruparIp('2001:db8::1')).toBe('2001:0db8:0000:0000::/64');
    expect(agruparIp('::1')).toBe('0000:0000:0000:0000::/64');
    // Con una IPv4 al final, que ocupa dos grupos.
    expect(agruparIp('1:2::5:6:7:8.9.10.11')).toBe('0001:0002:0000:0005::/64');
    expect(agruparIp('64:ff9b::198.51.100.7')).toBe('0064:ff9b:0000:0000::/64');
  });

  it('distingue redes /64 distintas', () => {
    expect(agruparIp('2001:db8:1:2::1')).not.toBe(agruparIp('2001:db8:1:3::1'));
  });
});
