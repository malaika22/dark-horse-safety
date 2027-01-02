import { sseBody } from './form-records';

describe('an SSE rating form of the client', () => {
  it('has the ratings of the new employee and of the mentor apart, each with its overall rating', () => {
    const fields = {
      'ARE YOU THE MENTOR OR SSE?': 'MENTOR', NAME: 'PAT EXAMPLE', 'SSE ASKS QUESTIONS': '8', 'OVERALL RATING': '9', 'LISTENS WELL': '7', 'OVERALL RATING.1': '6', COMMENTS: 'QA COMMENT',
    };
    const { sections } = sseBody({ fields } as never, new Map());
    const shown = Object.fromEntries(sections.map(({ title, items }) => [title, items.filter(({ text }) => text).map(({ question, text }) => `${question}: ${text}`)]));
    expect(shown).toEqual({
      'About this form': ['ARE YOU THE MENTOR OR SSE?: MENTOR', 'NAME: PAT EXAMPLE'],
      'Rating of the new employee (SSE), 0 to 10 each': ['SSE ASKS QUESTIONS: 8', 'OVERALL RATING: 9'],
      'Rating of the mentor, 0 to 10 each': ['LISTENS WELL: 7', 'OVERALL RATING: 6'],
      'Comments and signature': ['COMMENTS: QA COMMENT'],
    });
  });
});
