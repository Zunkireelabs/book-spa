import React from 'react';

// A detail page's name for the header breadcrumb. Put it inside <HeaderSlot>: AppHeader moves it onto the top trail
// (Org › Customers › this page), the same row every list page uses, and hides this heading. On phone it stays a plain title.
const PageCrumbs = ({ title }) => <h1 data-page-title className="text-title-2-medium text-text-primary truncate">{title}</h1>;

export default PageCrumbs;
