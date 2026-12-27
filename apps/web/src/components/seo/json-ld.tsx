import Script from 'next/script';

const site = 'https://www.smartduka.org/';
const publisher = { '@id': site + '#organization' };

function Entity({ data }: { data: Record<string, unknown> }) {
  const json = JSON.stringify({ '@context': 'https://schema.org', ...data }).replace(/</g, '\\u003c');
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}

export function OrganizationJsonLd() {
  return <Entity data={{
    '@type': 'Organization', ...publisher,
    name: 'DTB Technologies', url: 'https://www.dtbtech.org/',
    brand: { '@type': 'Brand', name: 'SmartDuka', url: site, logo: site + 'brand-icon' },
    contactPoint: {
      '@type': 'ContactPoint', contactType: 'SmartDuka customer support',
      areaServed: 'KE', telephone: '+254727068107', email: 'smartdukainfo@gmail.com',
      url: site + 'contact',
    },
  }} />;
}

export function WebSiteJsonLd() {
  return <Entity data={{
    '@type': 'WebSite', '@id': site + '#website', name: 'SmartDuka',
    alternateName: 'SmartDuka POS', url: site, publisher, inLanguage: 'en-KE',
  }} />;
}

export function SoftwareApplicationJsonLd() {
  return <Entity data={{
    '@type': 'WebApplication', '@id': site + '#software', name: 'SmartDuka',
    alternateName: 'SmartDuka POS', applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web browser', url: site, image: site + 'brand-icon',
    publisher, provider: publisher,
    description: 'Retail point of sale and stock management for Kenyan shops by DTB Technologies.',
    featureList: ['Barcode checkout', 'M-Pesa STK Push for configured shops', 'Carton-to-piece purchases',
      'Standalone KES Deni invoices and partial cash repayments', 'Sales reports'],
  }} />;
}

// FAQ Schema
interface FAQItem {
  question: string;
  answer: string;
}

export function FAQJsonLd({ faqs }: { faqs: FAQItem[] }) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  };

  return (
    <Script
      id="faq-jsonld"
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  );
}

// Product Schema for Pricing Plans
interface PricingPlan {
  name: string;
  description: string;
  price: number;
  priceCurrency?: string;
}

export function ProductJsonLd({ plan }: { plan: PricingPlan }) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: `SmartDuka ${plan.name}`,
    description: plan.description,
    brand: {
      '@type': 'Brand',
      name: 'SmartDuka',
    },
    offers: {
      '@type': 'Offer',
      price: plan.price,
      priceCurrency: plan.priceCurrency || 'KES',
      availability: 'https://schema.org/InStock',
      priceValidUntil: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
      seller: {
        '@type': 'Organization',
        name: 'SmartDuka',
      },
    },
  };

  return (
    <Script
      id={`product-${plan.name.toLowerCase()}-jsonld`}
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  );
}

// Breadcrumb Schema
interface BreadcrumbItem {
  name: string;
  url: string;
}

export function BreadcrumbJsonLd({ items }: { items: BreadcrumbItem[] }) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };

  return (
    <Script
      id="breadcrumb-jsonld"
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  );
}

export function WebPageJsonLd({ name, description, url }: { name: string; description: string; url: string }) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    '@id': `${url}#webpage`,
    name,
    description,
    url,
    isPartOf: {
      '@id': 'https://www.smartduka.org/#website',
    },
    about: {
      '@id': 'https://www.smartduka.org/#software',
    },
    publisher: {
      '@id': 'https://www.smartduka.org/#organization',
    },
    inLanguage: 'en',
  };

  return (
    <Script
      id="webpage-jsonld"
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  );
}

// Article/Blog Post Schema
interface ArticleProps {
  title: string;
  description: string;
  image: string;
  datePublished: string;
  dateModified?: string;
  author: string;
  url: string;
}

export function ArticleJsonLd({ article }: { article: ArticleProps }) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: article.description,
    image: article.image,
    datePublished: article.datePublished,
    dateModified: article.dateModified || article.datePublished,
    author: {
      '@type': 'Person',
      name: article.author,
    },
    publisher: {
      '@type': 'Organization',
      name: 'SmartDuka',
      logo: {
        '@type': 'ImageObject',
        url: 'https://www.smartduka.org/brand-icon',
      },
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': article.url,
    },
  };

  return (
    <Script
      id="article-jsonld"
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  );
}
