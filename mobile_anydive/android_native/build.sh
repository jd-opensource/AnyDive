#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:?Set ANDROID_HOME to an Android 35 SDK}}
export PATH="${JAVA_HOME:?Set JAVA_HOME to JDK 17}/bin:$PATH"
bt="$sdk/build-tools/${ANDROID_BUILD_TOOLS:-35.0.0}"
platform="$sdk/platforms/${ANDROID_PLATFORM:-android-35}/android.jar"
src=main
min_sdk=33
version=0.1.16
out="$PWD/.build"
case "${1:-}" in
    --release)
        store=${ANYDIVE_ANDROID_KEYSTORE:?Set ANYDIVE_ANDROID_KEYSTORE to the release keystore}
        [[ -f $store ]] || { echo "Release keystore not found" >&2; exit 1; }
        out="$out/release"
        apk="AnyDive-$version-android.apk"
        ;;
    "") version="$version-dev"; apk="AnyDive-Phone.apk" ;;
    *) echo "Usage: $0 [--release]" >&2; exit 2 ;;
esac
deps="${XDG_CACHE_HOME:-$HOME/.cache}/anydive-build"
mkdir -p "$out" "$deps"
work=$(mktemp -d "$out/tmp.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
res="$src/res"
mkdir "$work"/{classes,gen}
libs=()
fetch_library() {
    local path=$1 sha=$2 file="$deps/${1##*/}"
    if [[ ! -f "$file" ]] || ! echo "$sha  $file" | shasum -a 256 -c - >/dev/null; then
        curl -fsSL --retry 2 "https://maven-central.storage-download.googleapis.com/maven2/$path" -o "$work/download"
        echo "$sha  $work/download" | shasum -a 256 -c - >/dev/null
        mv "$work/download" "$file"
    fi
    libs+=("$file")
}
fetch_library com/squareup/okhttp3/okhttp/4.12.0/okhttp-4.12.0.jar b1050081b14bb7a3a7e55a4d3ef01b5dcfabc453b4573a4fc019767191d5f4e0
fetch_library com/squareup/okio/okio-jvm/3.6.0/okio-jvm-3.6.0.jar 67543f0736fc422ae927ed0e504b98bc5e269fda0d3500579337cb713da28412
fetch_library org/jetbrains/kotlin/kotlin-stdlib/1.9.10/kotlin-stdlib-1.9.10.jar 55e989c512b80907799f854309f3bc7782c5b3d13932442d0379d5c472711504
fetch_library org/jetbrains/annotations/13.0/annotations-13.0.jar ace2a10dc8e2d5fd34925ecac03e4988b2c0f851650c94b8cef49ba1bd111478
"$bt/aapt2" compile --dir "$res" -o "$work/res.zip"
"$bt/aapt2" link -I "$platform" --min-sdk-version "$min_sdk" --target-sdk-version 35 \
    --version-code 17 --version-name "$version" --manifest "$src/AndroidManifest.xml" \
    --java "$work/gen" -o "$work/base.apk" "$work/res.zip"
sources=()
while IFS= read -r source; do
    sources+=("$source")
done < <(find "$src/java" "$work/gen" -name '*.java')
javac -encoding UTF-8 --release 8 -cp "$platform:$(IFS=:;echo "${libs[*]}")" -d "$work/classes" "${sources[@]}"
javac -encoding UTF-8 --release 11 -classpath "$platform:$work/classes" -d "$work" test/java/app/anydive/phone/*Test.java
for test in test/java/app/anydive/phone/*Test.java; do
    java -ea -cp "$work/classes:$work" "app.anydive.phone.$(basename "$test" .java)"
done
jar cf "$work/app.jar" -C "$work/classes" .
"$bt/d8" --min-api "$min_sdk" --lib "$platform" --output "$work" "$work/app.jar" "${libs[@]}"
(cd "$work"; zip -q -0 base.apk classes*.dex)
"$bt/zipalign" -f -p 4 "$work/base.apk" "$work/aligned.apk"
if [[ ${1:-} == --release ]]; then
    # Read the password from the terminal or stdin. Never fall back to a test key.
    signing=(--ks "$store" --ks-key-alias anydive-phone --v4-signing-enabled false)
else
    store="$out/debug.keystore"
    if [[ ! -f $store ]]; then
        keytool -genkeypair -keystore "$store" -alias androiddebugkey -keyalg RSA \
            -keysize 2048 -validity 3650 -dname "CN=AnyDive Local Debug" -storepass android -keypass android
    fi
    signing=(--ks "$store" --ks-pass pass:android)
fi
"$bt/apksigner" sign "${signing[@]}" --out "$work/$apk" "$work/aligned.apk"
"$bt/apksigner" verify --verbose "$work/$apk"
"$bt/apksigner" verify --min-sdk-version "$min_sdk" --max-sdk-version "$min_sdk" "$work/$apk"
mv "$work/$apk" "$out/$apk"
if [[ ${1:-} == --release ]]; then
    (cd "$out"; shasum -a 256 "$apk" | tee SHA256SUMS.txt)
else
    if [[ -f $work/$apk.idsig ]]; then
        mv "$work/$apk.idsig" "$out/"
    fi
    shasum -a 256 "$out/$apk"
fi
