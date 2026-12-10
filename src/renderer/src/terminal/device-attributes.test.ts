import { describe, expect, it } from 'vitest';
import { DA1_REPLY, DA2_REPLY, DeviceAttributesResponder } from './device-attributes';

/** Sends the data to a new responder in chunks of `size` characters and joins the answers. */
function answerInChunks(data: string, size: number): string {
    const responder = new DeviceAttributesResponder();
    let replies = '';
    for (let index = 0; index < data.length; index += size) {
        replies += responder.answer(data.slice(index, index + size));
    }
    return replies;
}

describe('DeviceAttributesResponder', () => {
    it('answers DA1 in both forms', () => {
        expect(new DeviceAttributesResponder().answer('a\x1b[cb\x1b[0c')).toBe(DA1_REPLY + DA1_REPLY);
    });

    it('answers DA2 in both forms', () => {
        expect(new DeviceAttributesResponder().answer('\x1b[>c\x1b[>0c')).toBe(DA2_REPLY + DA2_REPLY);
    });

    it('answers the queries in their order', () => {
        expect(new DeviceAttributesResponder().answer('\x1b]11;?\x07\x1b[>c\x1b[c')).toBe(DA2_REPLY + DA1_REPLY);
    });

    it('does not answer other sequences', () => {
        const data = 'plain text c \x1b[?62;22c \x1b[1;2c \x1b[?u \x1b[6n \x1b[31mred\x1b[0m \x1b[2J';
        expect(new DeviceAttributesResponder().answer(data)).toBe('');
    });

    it('answers a query that is split between chunks', () => {
        const data = 'x\x1b[>0cy\x1b[cz\x1b[0c';
        for (let size = 1; size <= data.length; size++) {
            expect(answerInChunks(data, size)).toBe(DA2_REPLY + DA1_REPLY + DA1_REPLY);
        }
    });

    it('does not answer a query two times', () => {
        const responder = new DeviceAttributesResponder();
        expect(responder.answer('\x1b[c')).toBe(DA1_REPLY);
        expect(responder.answer('text')).toBe('');
    });
});
