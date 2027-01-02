// Independent C11 replay for atto.scalar.v1. No compiler headers or runtime.
// Arguments are the IR transcript and the exact signed-LEB result artifact.
#include <errno.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { LIMIT=8192 };
typedef struct { int boolean; int64_t value; } Value;
static Value stack[LIMIT];
static size_t count;

static int line(FILE *f,char out[64]) {
    for(int i=0;i<63;i++) {
        int c=fgetc(f);
        if(c=='\n') { out[i]=0; return 1; }
        if(c<32 || c>126) return 0;
        out[i]=(char)c;
    }
    return 0;
}

static uint64_t magnitude(int64_t n) {
    return n<0 ? (uint64_t)(-(n+1))+1 : (uint64_t)n;
}
static int arithmetic(const char *op,int64_t a,int64_t b,int64_t *v) {
    if(!strcmp(op,"add")) {
        if((b>0 && a>INT64_MAX-b) || (b<0 && a<INT64_MIN-b)) return 0;
        *v=a+b;
    } else if(!strcmp(op,"sub")) {
        if((b>0 && a<INT64_MIN+b) || (b<0 && a>INT64_MAX+b)) return 0;
        *v=a-b;
    } else if(!strcmp(op,"mul")) {
        uint64_t bound=(uint64_t)INT64_MAX+((a<0)!=(b<0));
        if(b && magnitude(a)>bound/magnitude(b)) return 0;
        *v=a*b;
    } else if(!strcmp(op,"div")) {
        if(!b || (a==INT64_MIN && b==-1)) return 0;
        *v=a/b;
    } else if(!strcmp(op,"rem")) {
        if(!b) return 0;
        *v=b==-1?0:a%b;
    } else if(!strcmp(op,"ashr")) {
        if(b<0 || b>63) return 0;
        while(b--) a=a/2-(a%2<0);
        *v=a;
    } else return 0;
    return 1;
}

static int replay(char *s) {
    char *op=strchr(s,' ');
    if(!op) return 0;
    *op++=0;
    int boolean=!strcmp(s,"bool");
    if(!boolean && strcmp(s,"i64")) return 0;
    char *arg=strchr(op,' '), *end, canonical[32];
    if(!arg) return 0;
    *arg++=0;
    errno=0;
    intmax_t n=strtoimax(arg,&end,10);
    if(errno || *end || n<INT64_MIN || n>INT64_MAX || (boolean && n!=0 && n!=1)) return 0;
    snprintf(canonical,sizeof canonical,"%" PRIdMAX,n);
    if(strcmp(canonical,arg)) return 0;
    if(!strcmp(op,"const")) {
        if(count>=LIMIT) return 0;
        stack[count++]=(Value){boolean,n};
        return 1;
    }
    if(!count) return 0;
    Value b=stack[--count];
    int64_t v;
    if(!strcmp(op,"neg") || !strcmp(op,"pos")) {
        if(boolean || b.boolean || (op[0]=='n' && b.value==INT64_MIN)) return 0;
        v=op[0]=='n'?-b.value:b.value;
    } else {
        if(!count) return 0;
        Value a=stack[--count];
        if(!strcmp(op,"guard0") || !strcmp(op,"guard1")) {
            if(!a.boolean || a.value!=op[5]-'0' || boolean!=b.boolean) return 0;
            v=b.value;
        } else if(a.boolean!=b.boolean) return 0;
        else if(!strcmp(op,"xor")) {
            if(boolean!=a.boolean) return 0;
            v=a.value^b.value;
        } else if(!boolean) {
            if(a.boolean || !arithmetic(op,a.value,b.value,&v)) return 0;
        } else if(!strcmp(op,"eq")) v=a.value==b.value;
        else if(!strcmp(op,"ne")) v=a.value!=b.value;
        else if(a.boolean) return 0;
        else if(!strcmp(op,"lt")) v=a.value<b.value;
        else if(!strcmp(op,"gt")) v=a.value>b.value;
        else if(!strcmp(op,"le")) v=a.value<=b.value;
        else if(!strcmp(op,"ge")) v=a.value>=b.value;
        else return 0;
    }
    if(v!=n) return 0;
    stack[count++]=(Value){boolean,v};
    return 1;
}

static int exact_result(FILE *f,int64_t v) {
    for(int i=0;i<10;i++) {
        int low=(int)((uint64_t)v&127);
        int more=v < -64 || v > 63;
        if(fgetc(f)!=low+128*more) return 0;
        if(!more) return fgetc(f)==EOF && !ferror(f);
        v=v/128-(v%128<0);
    }
    return 0;
}
static int verify(FILE *ir,FILE *artifact) {
    char s[64];
    if(!line(ir,s) || strcmp(s,"atto.scalar.v1")) return 0;
    for(int i=0;i<=LIMIT;i++) {
        if(!line(ir,s)) return 0;
        if(!strcmp(s,"return i64"))
            return count==1 && !stack[0].boolean && fgetc(ir)==EOF && !ferror(ir)
                && exact_result(artifact,stack[0].value);
        if(i==LIMIT || !replay(s)) return 0;
    }
    return 0;
}
int main(int argc,char **argv) {
    if(argc!=3) return 2;
    FILE *ir=fopen(argv[1],"rb"), *result=fopen(argv[2],"rb");
    if(!ir || !result) return 2;
    int ok=verify(ir,result);
    if(fclose(ir) || fclose(result)) return 2;
    return ok?0:1;
}
