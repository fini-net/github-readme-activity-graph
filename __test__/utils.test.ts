import express from 'express';
import request from 'supertest';
import { Utilities } from '../src/utils';
import { fakeQueryString, fakeQueryStringRes, options, themes } from './fakeInputs';
import { Handlers } from '../src/handlers';
import { createGraph } from '../src/createChart';

// TIMEZONE is the instance-wide fallback for the &timezone= param, so pin
// it away to keep the option-parsing expectations deterministic (the
// resolution tests below set and restore it).
const ORIGINAL_TIMEZONE_ENV = process.env.TIMEZONE;
delete process.env.TIMEZONE;

describe('Utilities Test', () => {
    const handlers = new Handlers();
    it('Query Options', () => {
        expect(
            fakeQueryString.map((arg) => {
                const utils = new Utilities(arg);
                return utils.queryOptions();
            }),
        ).toEqual(fakeQueryStringRes);
    });

    describe('Timezone resolution', () => {
        afterEach(() => {
            if (ORIGINAL_TIMEZONE_ENV === undefined) {
                delete process.env.TIMEZONE;
            } else {
                process.env.TIMEZONE = ORIGINAL_TIMEZONE_ENV;
            }
        });

        it('accepts a valid IANA zone name', () => {
            const utils = new Utilities({
                username: 'githubusername',
                timezone: 'America/Los_Angeles',
            } as any);
            expect(utils.queryOptions().timezone).toBe('America/Los_Angeles');
        });

        it('falls back to UTC for a name the tz database does not know', () => {
            const utils = new Utilities({
                username: 'githubusername',
                timezone: 'Mars/Olympus_Mons',
            } as any);
            expect(utils.queryOptions().timezone).toBe('UTC');
        });

        it('defaults to the TIMEZONE env var when the param is absent', () => {
            process.env.TIMEZONE = 'America/Los_Angeles';
            const utils = new Utilities({ username: 'githubusername' } as any);
            expect(utils.queryOptions().timezone).toBe('America/Los_Angeles');
        });

        it('falls back to UTC when the env var itself is invalid', () => {
            process.env.TIMEZONE = 'not a zone';
            const utils = new Utilities({ username: 'githubusername' } as any);
            expect(utils.queryOptions().timezone).toBe('UTC');
        });

        it('lets the param override the TIMEZONE env var', () => {
            process.env.TIMEZONE = 'America/New_York';
            const utils = new Utilities({
                username: 'githubusername',
                timezone: 'America/Los_Angeles',
            } as any);
            expect(utils.queryOptions().timezone).toBe('America/Los_Angeles');
        });

        it('anchors custom from/to to midnight in the zone (DST-aware)', () => {
            const utils = new Utilities({
                username: 'githubusername',
                from: '2026-11-01',
                to: '2026-11-30',
                timezone: 'America/Los_Angeles',
            } as any);
            const { from, to, days } = utils.queryOptions();
            // 2026-11-01 is still PDT (UTC-7); by 2026-11-30 the fall-back
            // has happened, so midnight is UTC-8.
            expect(from).toBe('2026-11-01T07:00:00.000Z');
            expect(to).toBe('2026-11-30T08:00:00.000Z');
            expect(days).toBe(29);
        });
    });

    // Testing express routes
    const fakeServer = () => {
        const app = express();
        app.use(express.urlencoded({ extended: false }));
        return app;
    };

    describe('GET /graph with correct credential', () => {
        // This test calls the live GitHub API through the /graph handler;
        // without a TOKEN (e.g. CI without repo secrets) it would fail, so
        // it is skipped instead of reporting a false negative.
        const maybeTest = process.env.TOKEN ? test : test.skip;
        maybeTest('responding', (done) => {
            const app = fakeServer();
            app.get('/graph', handlers.getGraph);
            request(app)
                .get('/graph?username=ashutosh00710')
                .expect('Content-Type', 'image/svg+xml; charset=utf-8')
                .expect('Cache-Control', 'public, max-age=1800')
                .expect('Content-Security-Policy', "script-src 'none'; sandbox")
                .expect(200, done);
        });
    });

    describe('GET /graph with incorrect credential', () => {
        test('responding', (done) => {
            const app = fakeServer();
            app.get('/graph', handlers.getGraph);
            request(app)
                .get('/graph?username=')
                .expect('Content-Type', 'image/svg+xml; charset=utf-8')
                .expect('Cache-Control', 'no-store, max-age=0')
                .expect('Content-Security-Policy', "script-src 'none'; sandbox")
                .expect(200, done);
        });
    });

    describe('Color sanitization', () => {
        it('falls back to the theme color when a color param is not valid hex', () => {
            const utils = new Utilities({
                username: 'githubusername',
                color: 'red} </style><script>alert(1)</script><style>{',
                bg_color: '"><script>alert(1)</script>',
                border_color: 'red;"/><script>alert(1)</script>',
                area_color: 'javascript:alert(1)',
                line: 'red</style><script>alert(1)</script>',
                point: 'red</style><script>alert(1)</script>',
                title_color: 'red} </style><script>alert(1)</script>',
            } as any);

            expect(utils.queryOptions().colors).toEqual(themes.default);
        });

        it('accepts valid hex color params unchanged', () => {
            const utils = new Utilities({
                username: 'githubusername',
                color: 'abc123',
                bg_color: 'fff',
            } as any);

            const { colors } = utils.queryOptions();
            expect(colors.color).toBe('abc123');
            expect(colors.bgColor).toBe('fff');
        });

        it('rejects hex-only values with a length CSS/SVG does not support', () => {
            const utils = new Utilities({
                username: 'githubusername',
                color: 'a', // 1 digit
                bg_color: 'ab', // 2 digits
                line: 'abcde', // 5 digits
                point: 'abcdefa', // 7 digits
            } as any);

            const { colors } = utils.queryOptions();
            expect(colors.color).toBe(themes.default.color);
            expect(colors.bgColor).toBe(themes.default.bgColor);
            expect(colors.lineColor).toBe(themes.default.lineColor);
            expect(colors.pointColor).toBe(themes.default.pointColor);
        });
    });

    describe('Title escaping', () => {
        it('escapes HTML in custom_title so it cannot break out of the SVG', async () => {
            const utils = new Utilities({
                username: 'githubusername',
                custom_title: '</h1><script>alert(document.domain)</script>',
            } as any);

            const { finalGraph } = await utils.buildGraph({
                name: 'someone',
                contributions: [{ contributionCount: 1, date: '1' }],
            });

            expect(finalGraph).not.toContain('<script>');
            expect(finalGraph).toContain('&lt;script&gt;');
        });
    });

    //- Chart Function ([Promise] Inside Graph Cards Class) ✔
    it('Graph Generation', async () => {
        expect.assertions(1);

        const days = [
            {
                contributionCount: 2,
                date: '1',
            },
            {
                contributionCount: 3,
                date: '2',
            },
            {
                contributionCount: 10,
                date: '3',
            },
            {
                contributionCount: 12,
                date: '4',
            },
            {
                contributionCount: 14,
                date: '5',
            },
        ];
        const graph: Promise<string> = await createGraph('line', options, {
            labels: days.map((day) => day.date),
            series: [
                {
                    name: 'current',
                    className: 'ct-series-current',
                    data: days.map((day) => day.contributionCount),
                },
            ],
        });
        expect(graph).toMatchSnapshot();
    });
});
