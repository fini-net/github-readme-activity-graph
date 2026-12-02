import { Fetcher } from '../src/fetcher';
import moment from 'moment';
import 'moment-timezone';
import {
    mockQueryCorrect,
    mockQueryIncorrect,
    mockFetchCorrect,
    mockFetchIncorrect,
    mockFetchGhosts,
} from './mockFunctions';
import { expectedQuery } from './fakeInputs';
import { UserDetails } from '../src/interfaces/interface';

describe('Fetching Tests', () => {
    const fetcher = new Fetcher('ashutosh00710');
    it('Query Test', () => {
        const expected = expectedQuery('ashutosh00710', [
            {
                from: '2022-05-01T00:00:00.000+00:00',
                to: '2022-06-01T00:00:00.000+00:00',
            },
        ]);
        expect(
            // @ts-ignore: testing private method
            fetcher.getGraphQLQuery([
                { from: '2022-05-01T00:00:00.000+00:00', to: '2022-06-01T00:00:00.000+00:00' },
            ]),
        ).toEqual(expected);
    });

    it('Query Test with ghosts', () => {
        const current = {
            from: '2022-05-01T00:00:00.000+00:00',
            to: '2022-06-01T00:00:00.000+00:00',
        };
        const ghost = {
            from: '2022-04-01T00:00:00.000+00:00',
            to: '2022-05-01T00:00:00.000+00:00',
        };
        expect(
            // @ts-ignore: testing private method
            fetcher.getGraphQLQuery([current, ghost]),
        ).toEqual(expectedQuery('ashutosh00710', [current, ghost]));
        expect(
            // @ts-ignore: testing private method
            fetcher.getGraphQLQuery([current, ghost]).query,
        ).toContain('$FROM0: DateTime!, $TO0: DateTime!, $FROM1: DateTime!, $TO1: DateTime!');
        expect(
            // @ts-ignore: testing private method
            fetcher.getGraphQLQuery([current, ghost]).query,
        ).toContain('c0: contributionsCollection(from: $FROM0, to: $TO0)');
        expect(
            // @ts-ignore: testing private method
            fetcher.getGraphQLQuery([current, ghost]).query,
        ).toContain('c1: contributionsCollection(from: $FROM1, to: $TO1)');
    });

    it('Fetching Contributions Test', async () => {
        // @ts-ignore: mocking private method
        fetcher.getGraphQLQuery = mockQueryCorrect;
        // @ts-ignore: mocking private method
        fetcher.fetch = mockFetchCorrect;

        const data = await fetcher.fetchContributions(31);
        expect(data).toEqual(expect.any(Object));
        if (typeof data === 'object') {
            expect(data.contributions).toEqual(expect.any(Array));
            expect(data.contributions.length).toEqual(31);
            expect(data.name).toEqual('Ashutosh Dwivedi');
            // No ghosts requested: the field must stay absent.
            expect(data.ghosts).toBeUndefined();
        }

        // @ts-ignore: mocking private method
        fetcher.getGraphQLQuery = mockQueryIncorrect;
        // @ts-ignore: mocking private method
        fetcher.fetch = mockFetchIncorrect;

        // @ts-ignore: this will always return a string
        fetcher.fetchContributions().then((data: string) => {
            expect(data).toEqual(`Can't fetch any contribution. Please check your username 😬`);
        });
    });

    it('Fetching Contributions with ghosts Test', async () => {
        // @ts-ignore: mocking private method
        fetcher.getGraphQLQuery = mockQueryCorrect;
        // @ts-ignore: mocking private method
        fetcher.fetch = mockFetchGhosts;

        // Three ghosts requested: c1 trims, c2 pads, c3 is missing and gets
        // skipped, so two ghost lines come back.
        const data = await fetcher.fetchContributions(31, undefined, undefined, 3);
        expect(data).toEqual(expect.any(Object));
        if (typeof data === 'string') {
            throw new Error('expected UserDetails');
        }
        const ghosts = (data as UserDetails).ghosts ?? [];
        expect((data as UserDetails).contributions.length).toEqual(31);
        expect(ghosts).toHaveLength(2);

        // c1: longer calendar trimmed to the current day count, keeping the
        // trailing days so indices stay aligned.
        expect(ghosts[0]).toHaveLength(31);

        // c2: 14 days returned for a 31-day window, padded at the front
        // with zero days.
        expect(ghosts[1]).toHaveLength(31);
        expect(ghosts[1].slice(0, 17).map((day) => day.contributionCount)).toEqual(
            Array(17).fill(0),
        );
        expect(ghosts[1].slice(17).map((day) => day.contributionCount)).toEqual([
            7, 3, 1, 0, 5, 2, 4, 6, 6, 0, 1, 8, 3, 2,
        ]);
    });
});

describe('Timezone Tests', () => {
    // Day bucket at `offset` days from today, as the raw YYYY-MM-DD dates
    // GitHub's contribution calendar returns.
    const isoDay = (offset: number) => moment.utc().add(offset, 'days').format('YYYY-MM-DD');

    it('anchors the window to local midnight in the zone', async () => {
        const fetcher = new Fetcher('chicks-net');
        const windows: Array<{ from: string; to: string }> = [];
        // @ts-ignore: mocking private method
        fetcher.getGraphQLQuery = (w: Array<{ from: string; to: string }>) => {
            windows.push(...w);
            return mockQueryCorrect();
        };
        // @ts-ignore: mocking private method
        fetcher.fetch = mockFetchCorrect;

        await fetcher.fetchContributions(31, undefined, undefined, 0, 'America/Los_Angeles');

        const startOfToday = moment().tz('America/Los_Angeles').startOf('day');
        expect(windows).toHaveLength(1);
        expect(windows[0].from).toBe(startOfToday.clone().subtract(30, 'days').utc().toISOString());
        // `to` reaches one day past the end of today as clock-skew buffer;
        // buckets past today are trimmed once the data is back.
        expect(windows[0].to).toBe(startOfToday.clone().add(2, 'days').utc().toISOString());
    });

    it('shifts ghost windows by whole window lengths in the zone', async () => {
        const fetcher = new Fetcher('chicks-net');
        const windows: Array<{ from: string; to: string }> = [];
        // @ts-ignore: mocking private method
        fetcher.getGraphQLQuery = (w: Array<{ from: string; to: string }>) => {
            windows.push(...w);
            return mockQueryCorrect();
        };
        // @ts-ignore: mocking private method
        fetcher.fetch = mockFetchGhosts;

        await fetcher.fetchContributions(31, undefined, undefined, 2, 'America/Los_Angeles');

        expect(windows).toHaveLength(3);
        // The windows are contiguous: each ghost ends exactly where the next
        // one starts, even when the range crosses a DST transition (a
        // plain-instant shift would land an hour off here).
        expect(windows[1].to).toBe(windows[0].from);
        expect(windows[2].to).toBe(windows[1].from);
    });

    it('drops buckets dated after today in the zone (premature rollover)', async () => {
        const fetcher = new Fetcher('chicks-net');
        // GitHub buckets each contribution by its creator's clock, so a
        // bucket for "tomorrow" (an API bot already working in the next UTC
        // day) can be returned before local midnight, alongside the empty
        // clock-skew buffer day.
        const weeks = [
            {
                contributionDays: [
                    { contributionCount: 2, date: isoDay(-1) },
                    { contributionCount: 3, date: isoDay(0) },
                    { contributionCount: 7, date: isoDay(1) },
                    { contributionCount: 0, date: isoDay(2) },
                ],
            },
        ];
        // @ts-ignore: mocking private method
        fetcher.getGraphQLQuery = mockQueryCorrect;
        // @ts-ignore: mocking private method
        fetcher.fetch = jest.fn().mockReturnValue(
            Promise.resolve({
                data: {
                    data: {
                        user: {
                            name: 'chicks',
                            c0: { contributionCalendar: { totalContributions: 12, weeks } },
                        },
                    },
                },
            }),
        );

        const data = await fetcher.fetchContributions(2, undefined, undefined, 0, 'UTC');
        expect(data).toEqual(expect.any(Object));
        if (typeof data === 'string') {
            throw new Error('expected UserDetails');
        }
        // Tomorrow's premature 7-contribution bucket and the buffer day are
        // gone; the series ends on today.
        expect(data.contributions.map((day) => day.contributionCount)).toEqual([2, 3]);
        expect(data.contributions.map((day) => day.isoDate)).toEqual([isoDay(-1), isoDay(0)]);
    });

    it('keeps a today bucket with zero contributions as the last day', async () => {
        const fetcher = new Fetcher('chicks-net');
        const weeks = [
            {
                contributionDays: [
                    { contributionCount: 4, date: isoDay(-1) },
                    { contributionCount: 0, date: isoDay(0) },
                    { contributionCount: 0, date: isoDay(1) },
                ],
            },
        ];
        // @ts-ignore: mocking private method
        fetcher.getGraphQLQuery = mockQueryCorrect;
        // @ts-ignore: mocking private method
        fetcher.fetch = jest.fn().mockReturnValue(
            Promise.resolve({
                data: {
                    data: {
                        user: {
                            name: 'chicks',
                            c0: { contributionCalendar: { totalContributions: 4, weeks } },
                        },
                    },
                },
            }),
        );

        const data = await fetcher.fetchContributions(2, undefined, undefined, 0, 'UTC');
        expect(data).toEqual(expect.any(Object));
        if (typeof data === 'string') {
            throw new Error('expected UserDetails');
        }
        expect(data.contributions.map((day) => day.contributionCount)).toEqual([4, 0]);
        expect(data.contributions.map((day) => day.isoDate)).toEqual([isoDay(-1), isoDay(0)]);
    });
});
