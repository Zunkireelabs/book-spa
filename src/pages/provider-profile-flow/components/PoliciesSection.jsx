import React from 'react';

const PoliciesSection = ({ cancellationPolicy }) => (
  <div className="py-8">
    <h2 className="font-normal text-[28px] tracking-[-0.01em] text-(--zn-foreground) mb-4">Policies</h2>
    <p className="text-base leading-relaxed text-(--zn-muted-foreground) whitespace-pre-wrap max-w-prose">
      {cancellationPolicy || 'No cancellation policy set yet.'}
    </p>
  </div>
);

export default PoliciesSection;
