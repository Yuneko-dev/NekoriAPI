import 'dayjs/locale/ar.js';
import 'dayjs/locale/ca.js';
import 'dayjs/locale/cs.js';
import 'dayjs/locale/da.js';
import 'dayjs/locale/de.js';
import 'dayjs/locale/el.js';
import 'dayjs/locale/es.js';
import 'dayjs/locale/fi.js';
import 'dayjs/locale/fr.js';
import 'dayjs/locale/he.js';
import 'dayjs/locale/hi.js';
import 'dayjs/locale/hu.js';
import 'dayjs/locale/id.js';
import 'dayjs/locale/it.js';
import 'dayjs/locale/ja.js';
import 'dayjs/locale/ko.js';
import 'dayjs/locale/nb.js';
import 'dayjs/locale/nl.js';
import 'dayjs/locale/pl.js';
import 'dayjs/locale/pt.js';
import 'dayjs/locale/ro.js';
import 'dayjs/locale/ru.js';
import 'dayjs/locale/sq.js';
import 'dayjs/locale/sr.js';
import 'dayjs/locale/sv.js';
import 'dayjs/locale/tr.js';
import 'dayjs/locale/uk.js';
import 'dayjs/locale/vi.js';
import 'dayjs/locale/zh-cn.js';
import 'dayjs/locale/zh-tw.js';

import dayjs from 'dayjs';
import calendar from 'dayjs/plugin/calendar.js';
import customParseFormat from 'dayjs/plugin/customParseFormat.js';
import duration from 'dayjs/plugin/duration.js';
import localeData from 'dayjs/plugin/localeData.js';
import localizedFormat from 'dayjs/plugin/localizedFormat.js';
import relativeTime from 'dayjs/plugin/relativeTime.js';

// LNReader plugins use the app's configured Day.js instance, notably for chapter dates.
dayjs.extend(calendar);
dayjs.extend(customParseFormat);
dayjs.extend(duration);
dayjs.extend(localeData);
dayjs.extend(localizedFormat);
dayjs.extend(relativeTime);

export default dayjs;
